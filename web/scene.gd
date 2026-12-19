extends Node
## Web 端的 LinHost。方法名和类型只从生成的白名单取得，WASM 只发送编号。
var api: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://framework/godot_binding/schema.json"))
var bridge: JavaScriptObject
var callback: JavaScriptObject
var deliver := Callable()
var slots := {}
var lookup := {}
var refs := {}
var subscriptions := []
var next := 1
var node_count := 0

func install(host: JavaScriptObject, send: Callable):
    bridge = host
    deliver = send
    callback = JavaScriptBridge.create_callback(_request)
    bridge.install(callback, JSON.stringify(api.methods), api.revision)
    reset()

func reset():
    for entry in subscriptions:
        var source = slots.get(entry[0])
        if is_instance_valid(source) and source.is_connected(entry[1],entry[3]):
            source.disconnect(entry[1],entry[3])
    subscriptions.clear()
    refs.clear()
    node_count = 0
    slots = {1:self}
    lookup = {get_instance_id():1}
    # 不复用上一局的节点编号。

func _exit_tree():
    reset()
    if bridge != null: bridge.install(null,"[]",0)
    callback = null
    deliver = Callable()

func dispatch(command: int, first: int, second: int):
    if deliver.is_valid(): return deliver.call(command, first, second)
    return -1

func _retain(obj) -> int:
    if !is_instance_valid(obj) or !(obj is Node): return 0
    var key = obj.get_instance_id()
    if lookup.has(key): return lookup[key]
    if next >= 2147483647: return 0
    next += 1
    # 资源和节点共用编号。若按 next 取模，交替加载资源和创建节点可能永远跳过清理。
    node_count += 1
    if node_count >= 64:
        node_count = 0
        for old in lookup.keys():
            if !is_instance_valid(slots.get(lookup[old])):
                slots.erase(lookup[old])
                lookup.erase(old)
        subscriptions = subscriptions.filter(func(item): return slots.has(item[0]))
    lookup[key] = next
    slots[next] = obj
    return next

func apply_batch(batch: Array) -> bool:
    for command in batch:
        var obj = slots.get(int(command[1]))
        if !is_instance_valid(obj): return false
        match command[0]:
            "flag":
                if command[2] == 1 and obj is CanvasItem: obj.visible = command[3] == 1
                elif command[2] == 2 and obj is BaseButton: obj.disabled = command[3] == 1
                else: return false
            "text":
                if !(obj is Label): return false
                obj.text = command[2]
            "position":
                if !(obj is Node2D): return false
                obj.position = Vector2(command[2],command[3])
            _: return false
    return true

func _request(values: Array):
    var packet = JSON.parse_string(values[1])
    var id := int(packet[1])
    var op := int(packet[0])
    var args: Array = packet[2]
    if !apply_batch(packet[3]):
        bridge.reply(values[0],"[-1,0]")
        return
    var result = _scene(-op,id,args) if op < 0 else _call_api(op,id,args)
    # null 表示调用失败。合法的零、false 和空字符串都需要单独回传。
    bridge.reply(values[0],JSON.stringify([0,0] if result == null else [1,result],"",true,true))

func _scene(op: int, id: int, args: Array):
    var kind := int(args[0])
    if op == 10:
        if id != 1 or int(args[1]) <= 0: return 0
        dispatch(int(args[1]),int(args[2]),0)
        return 1
    if op == 8: return _signal(id,kind,int(args[1]),int(args[2]))
    var obj = slots.get(id)
    if op == 3 or op == 4:
        var child = slots.get(int(args[1]))
        if !is_instance_valid(obj) or !is_instance_valid(child) or child == obj: return 0
        if op == 3:
            if child.get_parent() != null or child.is_ancestor_of(obj) or child.is_queued_for_deletion() or obj.is_queued_for_deletion(): return 0
            obj.add_child(child)
            return int(is_instance_valid(child) and child.get_parent() == obj)
        if child.get_parent() != obj: return 0
        obj.remove_child(child)
        return int(is_instance_valid(child) and child.get_parent() == null)
    if op == 5:
        if !is_instance_valid(obj) or obj.get_parent() or obj.is_inside_tree() or obj.is_queued_for_deletion(): return 0
        obj.free()
        return 1
    if kind < 1 or kind >= api.types.size(): return 0
    var cls = api.types[kind][0]
    var mode = api.types[kind][1]
    if op == 1:
        if mode == "resource": obj = refs.get(id)
        return int(is_instance_valid(obj) and obj.is_class(cls))
    if op == 2:
        if mode != "new" or !ClassDB.can_instantiate(cls): return 0
        return _retain(ClassDB.instantiate(cls))
    if op == 6:
        if mode != "resource" or refs.size() >= 128 or next >= 2147483647: return 0
        if !ResourceLoader.exists(args[1]): return 0
        var resource = ResourceLoader.load(args[1])
        if !resource or !resource.is_class(cls): return 0
        next += 1
        refs[next] = resource
        return next
    if op == 7:
        if !refs.has(id) or !refs[id].is_class(cls): return 0
        refs.erase(id)
        return 1
    if op == 9 and is_instance_valid(obj):
        var target = obj.get_node_or_null(NodePath(args[1]))
        if is_instance_valid(target) and target.is_class(cls): return _retain(target)
    return 0

func _signal(id: int, kind: int, command: int, action: int) -> int:
    if command <= 0 or kind < 1 or kind >= api.signals.size(): return 0
    var info = api.signals[kind]
    var source = slots.get(id)
    if !is_instance_valid(source) or !source.is_class(info[0]): return 0
    var key = StringName(info[1])
    for index in subscriptions.size():
        var entry = subscriptions[index]
        if entry[0] != id or entry[1] != key or entry[2] != command: continue
        if action == 2: return int(source.is_connected(key,entry[3]))
        if action != 3: return 0
        source.disconnect(key,entry[3])
        subscriptions.remove_at(index)
        return 1
    if action != 1: return 0
    if subscriptions.size() >= 256:
        subscriptions = subscriptions.filter(func(item): return is_instance_valid(slots.get(item[0])))
        if subscriptions.size() >= 256: return 0
    # 每次连接生成独立 Callable。bind 的相等比较不会区分绑定参数。
    var target = func(value = null):
        var payload := 0
        if value is Node: payload = _retain(value)
        elif value is bool: payload = int(value)
        dispatch(command,payload,0)
    if source.connect(key,target) != OK: return 0
    subscriptions.append([id,key,command,target])
    return 1

func _call_api(op: int, id: int, args: Array):
    if op < 1 or op >= api.methods.size(): return null
    var route = api.methods[op]
    if route == null or route[2].size() != args.size(): return null
    var obj = Input if route[0] == "Input" else slots.get(id) if slots.has(id) else refs.get(id)
    if !is_instance_valid(obj) or !obj.is_class(route[0]): return null
    for i in args.size():
        args[i] = _decode(route[2][i],args[i])
        if args[i] == null: return null
    var result = obj.callv(route[1],args)
    return _encode(route[3],result)

func _decode(kind: String, v):
    match kind:
        "int": return int(v)
        "bool","float","String": return v
        "StringName": return StringName(v)
        "Node":
            var node = slots.get(int(v))
            if is_instance_valid(node) and node is Node: return node
        "Texture2D","PackedScene","AudioStream","Mesh":
            var resource = refs.get(int(v))
            if resource and resource.is_class(kind): return resource
        "Vector2": return Vector2(v[0],v[1])
        "Vector2i": return Vector2i(int(v[0]),int(v[1]))
        "Vector3": return Vector3(v[0],v[1],v[2])
        "Color": return Color(v[0],v[1],v[2],v[3])
        "Quaternion": return Quaternion(v[0],v[1],v[2],v[3])
        "Transform2D": return Transform2D(Vector2(v[0],v[1]),Vector2(v[2],v[3]),Vector2(v[4],v[5]))
        "Transform3D":
            var basis = Basis(Vector3(v[0],v[1],v[2]),Vector3(v[3],v[4],v[5]),Vector3(v[6],v[7],v[8])).transposed()
            return Transform3D(basis,Vector3(v[9],v[10],v[11]))
    return null

func _encode(kind: String, v):
    match kind:
        "void": return 1
        "Node": return _retain(v)
        "bool","int","float","String": return v
        "Vector2","Vector2i": return [v.x,v.y]
        "Vector3": return [v.x,v.y,v.z]
        "Rect2","AABB": return _encode("Vector2" if kind == "Rect2" else "Vector3",v.position) + _encode("Vector2" if kind == "Rect2" else "Vector3",v.size)
        "Color": return [v.r,v.g,v.b,v.a]
        "Quaternion": return [v.x,v.y,v.z,v.w]
        "Transform2D": return [v.x.x,v.x.y,v.y.x,v.y.y,v.origin.x,v.origin.y]
        "Transform3D":
            var b = v.basis.transposed()
            return [b.x.x,b.x.y,b.x.z,b.y.x,b.y.y,b.y.z,b.z.x,b.z.y,b.z.z,v.origin.x,v.origin.y,v.origin.z]
    return null
