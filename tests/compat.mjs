// 用隔离目录中的副本故意破坏 Godot 描述，确认生成器和编译器确实拒绝它们。
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('..',import.meta.url))
const bin=path.join(root,'bin')
const dir=fs.mkdtempSync(path.join(bin,'compat_'))
const generator=path.join(bin,process.platform==='win32'?'bindgen.exe':'bindgen')
const api='extension_api.json', abi='gdextension_interface.json'
const read=name=>fs.readFileSync(path.join(bin,'api',name),'utf8')
const write=(name,bytes)=>fs.writeFileSync(path.join(dir,name),bytes)
const get=(list,name)=>list.find(row=>row.name===name)
function run(exe,args,expected) {
    const result=spawnSync(exe,args,{cwd:root,encoding:'utf8',windowsHide:true,timeout:90000})
    if (result.error) throw result.error
    const text=result.stdout+result.stderr
    if (expected) {
        assert.equal(result.status,1,text)
        assert.match(text,expected)
    } else assert.equal(result.status,0,text)
}
let rejected=0
function reject(file,change,error) {
    const original=read(file)
    const data=JSON.parse(original)
    change(data)
    write(file,JSON.stringify(data))
    run(generator,[dir,'src','check'],error)
    rejected++
    write(file,original)
}
try {
    for (const file of [api,abi]) write(file,read(file))
    const output=path.join(dir,'generated')
    fs.mkdirSync(output)
    run(generator,[dir,output,'write'])
    run(generator,[dir,output,'check'])
    for (const file of fs.readdirSync(output)) {
        const source=fs.readFileSync(path.join(root,'src',file),'utf8').replaceAll('\r\n','\n')
        assert.equal(fs.readFileSync(path.join(output,file),'utf8'),source,file)
    }
    reject(api,x=>x.header.precision='double',/single precision/)
    reject(api,x=>get(x.classes,'Control').inherits='Control',/Cyclic inheritance/)
    reject(api,x=>get(get(x.classes,'Node').methods,'move_child').arguments[0].type='int',/Invalid method: Node.move_child/)
    reject(api,x=>get(get(x.classes,'Node2D').methods,'set_position').hash++,/Outdated binding: .*tables.lin/)
    reject(api,x=>get(get(x.classes,'Control').methods,'set_position').arguments.pop(),/Invalid method: Control.set_position/)
    reject(api,x=>get(get(x.classes,'Sprite2D').properties,'frame').type='String',/Incompatible property: Sprite2D.frame/)
    reject(api,x=>get(get(x.classes,'BaseButton').signals,'pressed').arguments=[{type:'int'}],/Signal needs an argument adapter/)
    reject(api,x=>get(get(x.classes,'Skeleton3D').methods,'get_bone_name').arguments=[],/Invalid method: Skeleton3D.get_bone_name/)
    reject(api,x=>get(get(x.classes,'RayCast3D').methods,'add_exception').arguments[0].meta='optional',/Optional Node argument/)
    reject(api,x=>get(get(x.classes,'ShapeCast3D').methods,'get_collider').return_value.type='RID',/Invalid method: ShapeCast3D.get_collider/)
    reject(api,x=>get(get(x.classes,'RefCounted').methods,'unreference').return_value.type='int',/Invalid method: RefCounted.unreference/)
    reject(api,x=>get(x.classes,'BoxShape3D').inherits='Node3D',/Not a resource: BoxShape3D/)
    reject(api,x=>get(get(x.classes,'OmniLight3D').properties,'omni_range').index=-1,/Incompatible indexed property: OmniLight3D.omni_range/)
    reject(api,x=>get(x.builtin_class_member_offsets.find(t=>t.build_configuration==='float_64').classes,'Vector3').members[1].offset++,/Bad math layout/)
    reject(api,x=>get(x.builtin_class_sizes.find(t=>t.build_configuration==='float_64').sizes,'PackedVector4Array').size=24,/Unexpected ptrcall layout/)
    reject(api,x=>get(x.builtin_classes,'Dictionary').has_destructor=false,/Unexpected ptrcall layout/)
    reject(api,x=>get(x.builtin_classes,'Array').constructors[0].index=1,/Missing default constructor/)
    reject(abi,x=>get(x.types,'GDExtensionCallableCustomCall').arguments.pop(),/Callback signature changed/)
    reject(abi,x=>get(x.types,'GDExtensionInstanceBindingFreeCallback').arguments.pop(),/Callback signature changed/)
    reject(abi,x=>get(x.types,'GDExtensionInstanceBindingCallbacks').members.pop(),/Layout changed/)
    reject(abi,x=>get(x.types,'GDExtensionVariantGetInternalPtrFunc').arguments.pop(),/Callback signature changed/)
    reject(abi,x=>get(x.types,'GDExtensionCallError').members.pop(),/Layout changed/)
    reject(abi,x=>get(get(x.types,'GDExtensionVariantType').values,'GDEXTENSION_VARIANT_TYPE_CALLABLE').value++,/Unexpected Variant tag/)
    reject(abi,x=>get(x.interface,'object_method_bind_ptrcall').name='removed',/Missing definition/)
    // 使用真实生成物的文件级约束。先检查副本，再单独注入托管分配，避免误把其他错误当成通过。
    const src=path.join(dir,'src')
    fs.cpSync(path.join(root,'src'),src,{recursive:true})
    fs.copyFileSync(path.join(root,'lin.toml'),path.join(dir,'lin.toml'))
    const compiler=process.env.LIN||'lin'
    run(compiler,['check',dir])
    const generated=fs.readdirSync(output).filter(name=>name.endsWith('.lin'))
    assert(generated.includes('scene.lin') && generated.includes('values.lin'))
    for (const file of generated) {
        const target=path.join(src,file)
        const clean=fs.readFileSync(target)
        fs.appendFileSync(target,'\npub fun Wrong() -> List[I64] { [1,2] }\n')
        run(compiler,['check',dir],/SEM041.*@NoGC/)
        fs.writeFileSync(target,clean)
    }
    console.log('PASS deterministic generation,',rejected,'incompatible API fixtures and NoGC rejection in',generated.length,'generated files')
} finally {
    assert.equal(path.dirname(dir),bin)
    await fs.promises.rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:200})
}
