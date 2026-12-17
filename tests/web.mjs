// 单独加载同一份裸 WASM，验证导入和真实共享内存中的文本。
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const module = new WebAssembly.Module(readFileSync(new URL('../bin/probe.wasm', import.meta.url)))
assert.deepEqual(WebAssembly.Module.imports(module).map(i => i.module + '.' + i.name).sort(),
    ['env.gd_flag','env.gd_label','env.gd_lookup','env.gd_move'])
const decoder = new TextDecoder('utf-8', {fatal:true})
const text = (p,n) => decoder.decode(new Uint8Array(instance.exports.memory.buffer,p,n))
const calls = []
let failMove = false
const instance = new WebAssembly.Instance(module, {env:{
    gd_lookup(owner,p,n,kind) { calls.push([owner,text(p,n),kind]); return 1+kind },
    gd_label(id,p,n) { calls.push([id,text(p,n)]); return 1 },
    gd_move(id,x,y) { calls.push([id,x,y]); return failMove ? 0 : 1 },
    gd_flag(id,key,value) { calls.push([id,key,value]); return 1 }
}})
const dispatch = instance.exports.lin_command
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
console.log('BINDING_PASS wasm32-none')
