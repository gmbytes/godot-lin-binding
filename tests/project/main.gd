extends Node

func _ready():
    call_deferred("test")

func fail_at(label):
    print("BINDING_FAIL ", label)
    if not OS.has_feature("web"): get_tree().quit(1)

func test():
    var web = OS.has_feature("web")
    var host
    if web:
        host = load("res://backend.gd").new()
        if not host.attach(self): return fail_at("lookup")
    else:
        if not ClassDB.class_exists("LinHost"): return fail_at("class")
        host = ClassDB.instantiate("LinHost")
        add_child(host)
        if host.dispatch(0) != 1: return fail_at("lookup")
    if host.dispatch(1, -205, 91) != 1: return fail_at("present")
    if $Label.text != "测试 ✓" or not $Label.visible: return fail_at("unicode")
    if $Ship.position != Vector2(-205, 91) or $Ship.visible: return fail_at("position")
    if not $Button.visible or not $Button.disabled: return fail_at("button")
    if not web:
        if host.dispatch(5) != 0: return fail_at("wrong type")
        if host.dispatch(4, PackedByteArray([5,9,240])) != 3240: return fail_at("byte array")
        if host.dispatch(4, PackedByteArray([1,2,3,4,5])) != -1: return fail_at("oversize")
        if host.dispatch(4, PackedByteArray()) != 0: return fail_at("empty payload")
        if host.snapshot(0) != PackedInt32Array([42,-1,2026]): return fail_at("words")
    for op in [10,11,13,14,24,25,26,15]:
        var result = host.dispatch(op)
        if result != 1: return fail_at("scene %d = %d" % [op,result])
    if web and (host.node.slots.size() > 80 or !host.node.refs.is_empty()):
        return fail_at("stale web handles")
    $Button.pressed.emit()
    if host.dispatch(17) != 1 or host.dispatch(16) != 1: return fail_at("connect")
    $Button.pressed.emit()
    if host.dispatch(17) != 1 or host.dispatch(18) != 2: return fail_at("independent handlers")
    if host.dispatch(19) != 1 or host.dispatch(17) != 2: return fail_at("callable")
    $Button.button_pressed = true
    if host.dispatch(20) != 1: return fail_at("bool true")
    $Button.button_pressed = false
    if host.dispatch(20) != 0: return fail_at("bool false")
    if host.dispatch(21) != 1: return fail_at("area")
    for i in 3: await get_tree().physics_frame
    if host.dispatch(22) != 1: return fail_at("body_entered payload")
    if host.dispatch(23) != 1: return fail_at("listener reuse")
    await get_tree().process_frame
    if host.dispatch(12) != 1: return fail_at("queue_free")
    if host.dispatch(0) != 1 or not $Button.pressed.get_connections().is_empty(): return fail_at("reset listeners")
    $Button.pressed.emit()
    if host.dispatch(17) != 2: return fail_at("reset delivered stale command")
    if host.dispatch(15) != 1: return fail_at("reconnect")
    for i in 10000:
        if host.dispatch(2, -i, i) != 1: return fail_at("repeat")
    if $Ship.position != Vector2(-9999,9999): return fail_at("readback")
    $Ship.free()
    if host.dispatch(2, 1, 2) != (-2 if web else 0): return fail_at("freed")
    if not web:
        var other = ClassDB.instantiate("LinHost")
        add_child(other)
        if host.dispatch(3) != 2: return fail_at("create")
        other.free()
        if host.dispatch(3) != 1: return fail_at("drop")
        host.free()
        if not $Button.pressed.get_connections().is_empty(): return fail_at("stale receiver")
    print("BINDING_PASS ",OS.get_name()," scene, UI, signal, resources, physics, animation, 3D, input, timer, audio, 10000 moves, UTF8, wrong type, freed, release")
    if not web: get_tree().quit(0)
