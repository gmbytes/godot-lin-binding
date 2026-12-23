# godot-lin-binding

`0.2.0-preview` 用 Lin 0.20.2 调用 Godot 4.8 Standard 单精度 API。包名是 `godot`。原生平台通过 GDExtension C API 调用引擎，Web 和微信小游戏使用同一套 Lin 接口和 WASM 宿主。不需要修改 Godot 源码。

原生资源表用固定的空闲栈管理 128 个引用槽。每个槽独立递增代次，释放时先让旧句柄失效，等 Godot 引用释放后再回收槽位。容量测试覆盖满载拒绝、逐槽复用和重复释放。

## 在项目中使用

把仓库放入 `plugins/godot-lin-binding/`，按游戏的 `lin.toml` 所在位置调整依赖路径。已有 `[dependencies]` 时只添加依赖行。

```toml
[dependencies]
godot = { path = "./plugins/godot-lin-binding" }
```

示例中的 `root` 是宿主传入的 `LinHost` 节点。路径相对于它解析。每帧使用的节点可以保存句柄。下面的代码可以放在独立的 `--bare` 工程中，字符串常量在编译时转成 UTF-8 指针。

```lin
@file:NoGC
@file:Unsafe
import godot
import core.ffi

fun MoveShip(root: godot.Node) -> Bool {
    let ship = root.GetNode2DUtf8(ffi.CStr("../Ship") as *U8, 7)
    let p = godot.Vector2.New(12.5, -3.25)
    if !ship.SetPositionV(p) { return false }
    if let .Some(actual) = ship.GetPosition() { return actual == p }
    false
}
```

使用 Lin 运行时的游戏可以通过手写的 [hosted.lin](src/hosted.lin) 借用已有的 `String`。这里按键触发 `dispatch(3, 0, 0)`，由游戏的命令处理函数响应。

```lin
import godot

@NoGC
fun BindButton(root: godot.Node) -> Bool {
    let pressed = root.GetButton("../Target/Hit").Pressed()
    let action = godot.Callable.New(root, 3)
    return pressed.IsConnected(action) || pressed.Connect(action)
}
```

完整场景见[裸构建示例](tests/probe/src/scenes.lin)、[起步模板](https://github.com/gmbytes/godot-lin/tree/main/framework/templates/starter)和 [Tower 敌人管理](https://github.com/gmbytes/godot-lin/blob/main/examples/tower/fixed/game_bootstrap/enemies.lin)。

## 统一生成器

[godot_bindgen](tools/bindgen/) 读取 Godot 的 `extension_api.json` 和 `gdextension_interface.json`。[方法模型](tools/bindgen/schema.lin) 共用继承信息、参数、返回值、签名哈希和类型编号。独立生成基础场景绑定时由 `profile.lin` 选取方法。主工程按游戏的 `api_classes` 调用 [HostBindings](tools/bindgen/host_api.lin)，临时生成同一份公开签名对应的原生或 [WASM 实现](tools/bindgen/host_web.lin)。

- 原生固定签名使用 `object_method_bind_ptrcall`。按需绑定复用基础表中的方法，额外的方法按需解析。每次通过 ID 和类标签确认对象有效，临时文本在同步调用结束后释放。
- 主工程的 Web 与微信小游戏通过 `gd_typed` 传递按类型编码的参数和结果。两块 WASM 内存彼此独立。下文的独立裸构建示例有自己的精简宿主。
- 返回的节点按 Godot 继承表保留具体类型。`root.GetWindow().GetSize()`、`root.GetViewport().GuiGetFocusOwner()` 可以连续调用。空结果对应零句柄，跨帧使用时仍需检查调用结果。`parent.MoveChild(child,index)` 接受同一父节点下的普通子节点，负索引从末尾计算。WASM 将借用的节点与持有的资源分开解析，交给宿主时都使用对象槽。
- 动态方法和可变参数由 `V.Call` 走 Variant。签名明确的 `Variant` 参数可以直接按类型传递。主工程的 `V.AsArray()`、`V.AsDictionary()` 提供借用视图，不延长宿主值的寿命。
- 主工程声明 `api_classes` 含 `Line2D` 后，可用 `road.SetPoints(points.AsSlice()[0..count])` 同步提交整段局部坐标。生成的实例方法复用 `Line2DApi.SetPoints`。最多 1024 个点时使用栈上缓冲，更大的切片使用显式申请和释放的非托管内存，单次上限 16 MiB。临时槽由方法内部释放。

原生宿主通过 [lifecycle.lin](src/lifecycle.lin) 提供父节点类型、注册、清理、扩展信号名称和信号参数转发钩子。独立构建使用 `Node` 和基础信号表。主工程在临时编译目录选用自己的 `lifecycle.lin`，以 `Node2D` 接入通知、输入和按需信号，直接复用子模块的注册和连接代码。

## 生成代码的无 GC 保证

[lin.toml](lin.toml) 声明 `bare = true`。生成器给每份 Lin 输出写入 `@file:NoGC`，并拒绝会引入托管运行时的代码。基础场景方法都可在没有 `hosted.lin` 的情况下使用。下表的七份 Lin 文件中没有 `String` 参数、`fixed`、`HAS_GC` 分支、托管容器和捕获闭包。

| 生成文件 | 作用 |
|---|---|
| [abi.lin](src/abi.lin)、[interface.lin](src/interface.lin) | 原生结构布局、回调和 C 接口 |
| [values.lin](src/values.lin) | 16 个按值传递的数学类型及布局检查 |
| [codes.lin](src/codes.lin)、[tables.lin](src/tables.lin) | 类型、方法和信号编号，协议版本，原生 MethodBind 和类标签缓存 |
| [scene.lin](src/scene.lin) | 场景句柄、继承转发、属性读写、默认参数、信号和类型转换 |
| [routes.lin](src/routes.lin) | 原生和裸 WASM 内联方法编号。主工程 Web 使用同名的类型化方法，便于链接器剔除游戏未调用的接口 |
| [schema.json](src/schema.json) | Web 和微信宿主读取的协议数据，不包含可执行代码 |

`just nogc` 在临时目录移除手写字符串适配，逐个引用生成的场景方法、数学类型构造器和原生注册入口，禁用缓存并执行 `--bare` 编译和链接。还会检查产物中的运行时符号和 WASM 导入、导出。在主工程中可执行 `just binding-nogc`。另有 `just compat` 向七份生成的 Lin 源码副本逐一注入托管列表分配，要求编译器全部以 `SEM041` 拒绝。

主工程按需生成的 `*Api` 也标记 `@file:NoGC`，在有运行时的构建中可借用 Lin 字符串。无 GC 范围是 Lin 绑定层。离线 [Lin 生成器](tools/bindgen/)、游戏状态、Godot 对象、JS 和 GDScript 宿主仍可分配内存。`hosted.lin` 也受 `@file:NoGC` 约束，只有启用 Lin 运行时才参与编译，`fixed` 的借用限于同步调用。

## 调用和生命周期

持有场景节点的类型化句柄后，可以直接调用生成的实例方法。以下示例只用基础绑定。`SetPosition` 接收整数坐标，保留小数时用 `SetPositionV`。

```lin
import godot

struct Actor {
    node: godot.Node2D
    body: godot.Sprite2D
    hp: godot.ProgressBar
}

@NoGC
fun Sync(actor: Actor, button: godot.Button, x: I32, y: I32, frame: I64, health: F64, visible: Bool) -> Bool {
    actor.node.SetPosition(x,y) && actor.body.SetFrame(frame) &&
        actor.hp.SetValue(health) && button.SetVisible(visible)
}
```

当前配置选取 115 个类、1,138 个 MethodBind 签名、411 组属性和 50 个信号。继承转发、默认参数和索引属性会产生多个 Lin 入口，不能将入口数量当作 Godot 方法数。通用场景配置见 [profile.lin](tools/bindgen/profile.lin)。[3D 配置](tools/bindgen/spatial.lin)列出 56 个场景与资源类，包括相机、灯光、环境、网格、材质、物理体、投射查询、骨骼、路径、导航、粒子和空间音频。照明和贴图等索引属性按 Godot 元数据生成具名入口，例如 `sun.SetLightEnergy(1.25)`、`light.SetOmniRange(6.5)` 和 `material.SetAlbedoTexture(texture)`。

- **值与错误**　在 Godot 主线程调用。数值和结构体读回使用可选值，`.None` 表示失败。`false`、`0`、空文本可以是有效结果。找不到节点或类型不匹配时返回零句柄。`AsNode()` 用于向上转换，`Node.AsNode2D()` 会检查实际类型。
- **UTF-8**　`*Utf8` 接口的长度单位是字节。调用者保证缓冲区在同步调用期间有效。`GetTextUtf8` 返回所需字节数，空间不足不写入，不补结尾零，失败返回 `-1`。`BorrowBytes` 借用 Godot Variant，跨调用的数据应由宿主复制。`ReturnWords` 写入由 Godot 管理的数组。
- **场景树**　`New()` 或 `PackedScene.Instantiate()` 创建未挂载节点。`AddChild` 后由树管理。已挂载的节点可用 `QueueFree` 延迟释放，或先 `RemoveChild` 再 `FreeDetached`。同步释放仅允许无父节点、未入树、未排队删除的节点。不要持久化句柄。
- **资源**　`ResourceLoader.LoadBoxMeshUtf8` 等加载方法、`BoxMesh.New()` 等构造方法以及 `GetMesh()`、`GetShape()`、`GetActiveMaterial(0)` 等返回资源的方法，每次成功调用都持有一份引用，用完调用一次 `Release()`。复制或 `AsBoxMesh()` 等类型转换共享原引用。保留原句柄，以便转换失败时仍能释放。给节点设置资源后可以释放自己的引用。原生每个扩展、主工程 Web 每个宿主最多同时持有 128 份场景资源引用。参见 [3D 资源与容量用例](tests/probe/src/spatial.lin)。
- **投射查询**　`RayCast3D.GetCollider()` 和 `ShapeCast3D.GetCollider(index)` 会校验碰撞对象。无命中或命中非节点时返回空节点。需要完整 Object、RID 或空间查询结果时在主工程使用按需生成的 API。
- **信号**　`Connect`、`IsConnected`、`Disconnect` 使用相同的源、信号、接收者与正整数命令号。接收者必须是 `LinHost`。`Callable.Call()` 可直接触发。回调为 `dispatch(command, payload, 0)`，无参数时 payload 为 0，布尔值为 0 或 1，节点参数为当前会话的节点句柄。Godot-Lin 宿主的按需信号还可传递一个整数、浮点数、字符串或 StringName。此时 payload 是仅在同步回调期间有效的 Variant 栈槽位，由宿主在返回前释放。每个原生扩展或 Web 宿主最多 256 个同时连接。重开和释放宿主时应清理连接。
- **原生**　通过 [Start、Register 和 Stop](src/native.lin) 初始化扩展，提供实例和回调。[节点记录](src/instances.lin)只在主线程使用。首次调用按完整实例 ID 查找并注册引擎释放回调，后续调用核对 ID 和类标签。4096 个槽位发生冲突时走 ObjectDB 查询。释放时清空对应记录，扩展卸载前解绑。游戏代码只持有 ID。见[最小扩展入口](tests/probe/src/native.lin)与[加载配置](tests/project/probe.gdextension)。
- **独立裸 WASM**　[bridge.js](web/bridge.js) 的 `install(callback, JSON.stringify(schema))` 可从完整清单读取资源类型。宿主需要保存资源引用并返回正整数句柄。[精简示例](web/scene.gd)仅传方法表，支持原有的四种资源，不包含完整 3D 资源管理。主工程通过 LinHost 接入，无需该脚本。`CheckProtocol()` 在启动时核对版本。`gd_move`、`gd_label` 和 `gd_flag` 返回入队状态，宿主按序执行批次。同步读回前会刷新之前的写入。

## 生成与验证

安装 just 和 Lin 0.20.2。可用环境变量 `LIN`、`GODOT` 指定可执行文件的绝对路径，默认从 PATH 查找。Windows 使用 Godot 控制台版。Just 直接调用 Lin 和 Godot。自动化测试使用 Node.js 24 内置模块，`just smoke` 在 `bin/` 内新建临时工程，核对运行日志后清理。

| 命令 | 用途 |
|---|---|
| `just test` | 运行生成器单测，检查无 GC 包，编译 Windows x64 与 wasm32 验证程序，无需 Godot |
| `just nogc` | 独立检查所有生成入口，覆盖 Windows x64 和 wasm32 |
| `just test-web` | 执行裸 WASM、协议版本、读写顺序、UTF-8、过期与缺失回复测试 |
| `just check` | 用 Godot 导出两份 JSON，比较所有生成物，不改动源码 |
| `just generate` | 按当前配置重新生成七份 Lin 源码和 Web 协议数据 |
| `just compat` | 检查两次生成一致、错误签名、布局、继承和过期输出等反例 |
| `just smoke` | 在 Windows Godot 中运行 [2D 与 UI](tests/project/main.tscn)、[动画](tests/project/enemy.tscn)和[独立 3D 场景](tests/project/stage_3d.tscn) |

扩展裸构建的基础场景接口时，先在 [profile.lin](tools/bindgen/profile.lin) 声明使用的类、方法、属性或信号。新参数类型还需要补充原生与 Web 编解码和失败用例。运行 `just generate`、`just check`、`just nogc`、`just compat` 和场景测试。提交生成物，保留本机导出的完整 JSON 和测试产物在 Git 忽略的 `bin/` 下。

## 主工程的跨平台检查

在 [godot-lin](https://github.com/gmbytes/godot-lin) 根目录运行 `just binding-all`，对 Windows、Linux、Android x86_64 与 ARM64、macOS ARM64、iOS ARM64 和 WASM 做七目标裸构建。主仓库使用官方 Lin 工具链，Linux、Android 和 Apple 静态库的宿主链接由主仓库完成。详见[工具链说明](https://github.com/gmbytes/godot-lin/blob/main/docs/validation.md#lin-工具链)。

主工程的 `just binding-scenes` 在 Windows Godot 和完整 WebGL 2 上运行 [3D 测试场景](tests/project/stage_3d.tscn)，截取完整 Web 的实帧到 `bin/reports/bindings/stage_3d.png`。精简 Web 和微信浏览器模拟检查 2D 行为及缺失 3D 类时的失败返回。交叉编译与浏览器模拟不能替代真机验收。

本仓库沿用 [Apache-2.0](LICENSE) 许可。
