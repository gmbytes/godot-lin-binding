extends Node

func _ready():
    call_deferred("test")

func fail_at(label):
    print("BINDING_FAIL ", label)
    get_tree().quit(1)

func test():
    if not ClassDB.class_exists("LinHost"): return fail_at("class")
    var host = ClassDB.instantiate("LinHost")
    add_child(host)
    if host.dispatch(0) != 1: return fail_at("lookup")
    if host.dispatch(1, -205, 91) != 1: return fail_at("present")
    if $Label.text != "测试 ✓" or not $Label.visible: return fail_at("unicode")
    if $Ship.position != Vector2(-205, 91) or $Ship.visible: return fail_at("position")
    if not $Button.visible or not $Button.disabled: return fail_at("button")
    if host.dispatch(5) != 0: return fail_at("wrong type")
    if host.dispatch(4, PackedByteArray([5,9,240])) != 3240: return fail_at("byte array")
    if host.dispatch(4, PackedByteArray([1,2,3,4,5])) != -1: return fail_at("oversize")
    if host.dispatch(4, PackedByteArray()) != 0: return fail_at("empty payload")
    if host.snapshot(0) != PackedInt32Array([42,-1,2026]): return fail_at("words")
    for i in 10000:
        if host.dispatch(2, -i, i) != 1: return fail_at("repeat")
    if $Ship.position != Vector2(-9999,9999): return fail_at("readback")
    $Ship.free()
    if host.dispatch(2, 1, 2) != 0: return fail_at("freed")
    var other = ClassDB.instantiate("LinHost")
    add_child(other)
    if host.dispatch(3) != 2: return fail_at("create")
    other.free()
    if host.dispatch(3) != 1: return fail_at("drop")
    host.free()
    print("BINDING_PASS ",OS.get_name()," 9 methods, 10000 moves, UTF8, 2 packed arrays, wrong type, freed, release")
    get_tree().quit(0)
