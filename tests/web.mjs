// 单独加载同一份裸 WASM，验证导入和真实共享内存中的文本。
import assert from 'node:assert/strict'
import '../web/bridge.js'
import {readFileSync} from 'node:fs'
const module = new WebAssembly.Module(readFileSync(new URL('../bin/probe.wasm', import.meta.url)))
assert.deepEqual(WebAssembly.Module.imports(module).map(i => i.module + '.' + i.name).sort(),
    ['env.gd_call','env.gd_flag','env.gd_label','env.gd_lookup','env.gd_move','env.gd_protocol','env.gd_scene'])
const decoder = new TextDecoder('utf-8', {fatal:true})
const text = (p,n) => decoder.decode(new Uint8Array(instance.exports.memory.buffer,p,n))
const calls = []
let failMove = false
const instance = new WebAssembly.Instance(module, {env:{
    gd_protocol(revision) { return revision === version ? 1 : 0 },
    gd_call() { throw Error("Unexpected call in legacy batch test") },
    gd_scene() { throw Error("Unexpected scene operation in legacy batch test") },
    gd_lookup(owner,p,n,kind) { calls.push([owner,text(p,n),kind]); return 1+kind },
    gd_label(id,p,n) { calls.push([id,text(p,n)]); return 1 },
    gd_move(id,x,y) { calls.push([id,x,y]); return failMove ? 0 : 1 },
    gd_flag(id,key,value) { calls.push([id,key,value]); return 1 }
}})
const dispatch = instance.exports.lin_command
const schema = JSON.parse(readFileSync(new URL('../src/schema.json',import.meta.url),'utf8'))
let version = -1
assert.equal(dispatch(0,0,0),0,'mismatched API profile')
version = Number(schema.revision)
assert.equal(dispatch(1,0,0),0)
assert.equal(calls.length,0)
assert.equal(dispatch(0,0,0),1)
assert.equal(dispatch(1,-3,7),1)
assert.deepEqual(calls,[
    [1,'../Label',1],[1,'../Ship',2],[1,'../Button',3],
    [2,'测试 ✓'],[2,1,1],[3,-3,7],[3,1,0],[4,1,1],[4,2,1]
])
for(let i=1;i<=10000;i++) {
    calls.length=0
    assert.equal(dispatch(2,-i,i),1)
    assert.deepEqual(calls,[[3,-i,i]])
}
failMove=true
assert.equal(dispatch(2,1,2),0)
// 真实 JS 宿主的请求配对、顺序与内存边界。无需浏览器和 Godot。
const memory=new ArrayBuffer(512)
const view=new DataView(memory)
const host=globalThis.createGodotBindingHost(()=>memory,b=>decoder.decode(b))
const table=[null,['Node2D','get_position',[],'Vector2'],['Label','get_text',[],'String'],
    ['Input','get_axis',['StringName','StringName'],'float'],['Range','set_value',['float'],'void'],
    ['Node','move_child',['Node','int'],'void']]
let replies=0
host.install((token,message)=>{
    const [op,id,args,batch]=JSON.parse(message)
    assert.equal(host.reply(token-1,'[1,0]'),false)
    let value
    switch(op) {
        case 1:
            if (id===99) return
            assert.deepEqual(batch,[['position',2,-11,17]])
            value=[-11,17]
            break
        case 2: value='星⭐'; break
        case 3: assert.deepEqual(args,['ui_left','ui_right']); value=-0.5; break
        case 5: assert.deepEqual(args,[6,-1]); value=1; break
        default: assert.fail('Unexpected route '+op)
    }
    replies++
    assert(host.reply(token,JSON.stringify([1,value])))
    assert.equal(host.reply(token,'[1,1]'),false)
},JSON.stringify(table),version)
const env=host.imports
assert.equal(env.gd_protocol(version+1),0)
assert.equal(env.gd_protocol(version),1)
assert.equal(env.gd_move(2,0,0),0)
const result=JSON.parse(host.run(()=>{
    assert(env.gd_move(2,-11,17))
    assert(env.gd_call(2,1,0,16,8))
    assert.equal(view.getFloat32(16,true),-11)
    assert.equal(view.getFloat32(20,true),17)
    for (const stride of [4,8]) {
        for (const [i,action] of ['ui_left','ui_right'].entries()) {
            const record=64+i*16, ptr=160+i*16
            view.setUint32(32+stride*i,record,true)
            view.setUint32(record,ptr,true)
            view.setUint32(record+stride,action.length,true)
            new Uint8Array(memory,ptr,action.length).set(new TextEncoder().encode(action))
        }
        assert(env.gd_call(0,3,32,48,stride))
        assert.equal(view.getFloat64(48,true),-0.5)
    }
    view.setUint32(208,256,true)
    for (const n of [3,6]) {
        view.setUint32(212,n,true)
        assert(env.gd_call(2,2,0,208,8))
        assert.equal(view.getUint32(216,true),6)
        assert.equal(view.getUint8(256)===0,n===3)
    }
    assert.equal(decoder.decode(new Uint8Array(memory,256,6)),'星⭐')
    assert.equal(env.gd_call(2,99,0,0,8),0)
    view.setUint32(32,48,true)
    view.setFloat64(48,NaN,true)
    assert.equal(env.gd_call(2,4,32,0,8),0)
    view.setUint32(32,48,true)
    view.setUint32(36,56,true)
    view.setUint32(48,6,true)
    view.setBigInt64(56,-1n,true)
    assert.equal(env.gd_call(2,5,32,0,4),1)
    return 42
}))
assert.deepEqual(result,{value:42,batch:[]})
assert.equal(replies,6)
assert.deepEqual(JSON.parse(host.run(()=>{
    assert.equal(env.gd_call(99,1,0,16,8),0)
    assert.equal(env.gd_move(2,5,6),0)
    return 42
})),{value:-2,batch:[]})
assert.deepEqual(JSON.parse(host.run(()=>env.gd_move(2,0,0))),{value:1,batch:[['position',2,0,0]]})
// 在同步回调中重开时，旧请求不能回写上一局的缓冲区或命令。
host.install(token=>{
    host.reset()
    assert.equal(host.reply(token,'[1,[123,456]]'),false)
    assert.deepEqual(JSON.parse(host.run(()=>env.gd_move(1,2,3))),{value:1,batch:[['position',1,2,3]]})
},JSON.stringify(table),version)
view.setFloat32(16,32,true)
assert.deepEqual(JSON.parse(host.run(()=>{
    assert.equal(env.gd_call(2,1,0,16,8),0)
    assert.equal(view.getFloat32(16,true),32)
    assert.equal(env.gd_move(2,3,4),0)
    return 1
})),{value:-2,batch:[]})
// A standalone host can consume the generated table without maintaining
// its own parallel list of 3D resource classes.
const route=(owner,method)=>schema.methods.findIndex(row=>row && row[0]===owner && row[1]===method)
const shapeGet=route('CollisionShape3D','get_shape'), shapeSet=route('CollisionShape3D','set_shape')
const material=route('MeshInstance3D','get_active_material')
let ticket=37
host.install((token,message)=>{
    const [op,id,args]=JSON.parse(message)
    assert.equal(id,12)
    if (op===shapeSet) assert.deepEqual(args,[37])
    else if (op===material) assert.deepEqual(args,[0])
    else assert.equal(op,shapeGet)
    assert(host.reply(token,JSON.stringify([1,op===shapeSet?1:ticket])))
},JSON.stringify(schema))
assert.equal(env.gd_protocol(version),1)
assert.deepEqual(JSON.parse(host.run(()=>{
    for (const stride of [4,8]) {
        assert.equal(env.gd_call(12,shapeGet,0,48,stride),1)
        assert.equal(view.getUint32(48,true),37)
        view.setUint32(32,48,true)
        assert.equal(env.gd_call(12,shapeSet,32,0,stride),1)
        view.setBigInt64(48,0n,true)
        assert.equal(env.gd_call(12,material,32,56,stride),1)
        assert.equal(view.getUint32(56,true),37)
    }
    for (ticket of [0,-1,0x80000000,1.5]) {
        assert.equal(env.gd_call(12,shapeGet,0,56,4),0)
        assert.equal(view.getUint32(56,true),37)
    }
    return 1
})),{value:1,batch:[]})
console.log('BINDING_PASS wasm32-none, protocol, 3D resource tickets, ordered readback, UTF8, reset, stale and missing replies')
