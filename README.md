# godot-lin-binding

用 Lin 0.11.1 调用 Godot 4.8 Standard 单精度 API。包名为 `godot`。原生端通过 GDExtension C 接口调用 Godot，Web 和微信通过 WASM 导入调用宿主。使用官方 Godot 即可，无需修改引擎源码。

## 在 Lin 项目中使用

将仓库检出到项目的 `plugins/godot-lin-binding/`，在游戏的 `lin.toml` 添加本地依赖。已有 `[dependencies]` 时只添加第二行。

```toml
[dependencies]
godot = { path = "./plugins/godot-lin-binding" }
```

宿主初始化完成后，把根节点传给游戏代码。在带 Lin 运行时的构建中，字符串参数会在调用期间借用 UTF-8 数据。

```lin
import godot

@NoGC
fun Show(root: godot.Node, title: String) -> Bool {
    let label = root.GetLabel("../Label")
    let ship = root.GetNode2D("../Ship")
    return label.SetText(title) && ship.SetPosition(40, 80)
}
```

每帧移动对象时应复用已经查找到的节点句柄。原生端每次调用按实例 ID 检查对象和类型。Web 端返回入队状态，宿主执行批次时检查对象是否有效。

| 类型 | 已提供的方法 |
|---|---|
| `Node` | `GetLabel`、`GetNode2D`、`GetButton` |
| `Node2D` | `SetPosition`、`SetVisible` |
| `Label` | `SetText`、`SetVisible` |
| `Button` | `SetDisabled`、`SetVisible` |

## 无 GC 边界

[绑定源码](src/)使用 `@file:NoGC`，包声明 `bare = true`。独立的 `--bare` 调用示例在 [tests/probe](tests/probe/src/common.lin)。无运行时构建使用 `GetLabelUtf8`、`GetNode2DUtf8`、`GetButtonUtf8` 和 `SetTextUtf8`。调用者提供在本次调用期间有效的指针和字节长度。带运行时的构建可以继续用上表中的字符串方法。Godot 内部的对象、JS 宿主、外部回调及离线生成器的分配不在 Lin 绑定的保证范围内。

- 原生端在主线程调用 [Start、Register 和 Stop](src/native.lin)。宿主提供实例分配、释放、命令和快照回调。参见[最小扩展入口](tests/probe/src/native.lin)及[加载配置](tests/project/probe.gdextension)。
- `BorrowBytes` 的数据属于传入的 Godot Variant，只能在该对象有效的借用期内读取。需要跨调用持有时由宿主复制。`ReturnWords` 将调用方提供的数据写入 Godot 持有的数组。
- Web 和微信实现 [env.gd_lookup、gd_label、gd_move、gd_flag](src/web.lin) 四个导入。宿主须在返回前消费或复制内存中的文本。最小协议测试见 [tests/web.mjs](tests/web.mjs)。
- 游戏状态、服务队列、热更新和平台导出由宿主负责。完整接入示例见 [godot-lin](https://github.com/gmbytes/godot-lin)。

## 生成与验证

安装 just 和 Lin 0.11.1。默认从 PATH 查找 `lin` 和 `godot`，也可把环境变量 `LIN`、`GODOT` 设置为相应可执行文件的绝对路径。Windows 上使用 Godot 的控制台程序。

| 命令 | 用途 |
|---|---|
| `just test` | 运行生成器单元测试，检查无 GC 包，编译 Windows x64 和 wasm32 的独立验证程序。无需 Godot。 |
| `just test-web` | 使用 Node.js 24 检查 WASM 导入、中文文本、失败返回和 1 万次移动。 |
| `just check` | 使用本机 Godot 导出两份 JSON，检查生成源码是否过期。 |
| `just generate` | 用 [Lin 生成器](tools/bindgen/)重建 `src/abi.lin`、`src/interface.lin`、`src/scene.lin`。 |
| `just smoke` | 在 Windows x64 的 Godot 中加载扩展并检查实际节点状态、数组读写和释放。 |

只提交生成源码。本机导出的 JSON、测试工程和二进制保存在 Git 忽略的 `bin/`。新增方法时先在 [Methods](tools/bindgen/scene.lin) 声明所属类和签名，补齐原生及 WASM 的转换、用例，再运行生成和校验命令。类方法经 MethodBind 和 ptrcall 调用。内置类型的方法另用 Godot 的内置方法查询接口。

## 跨平台构建

本包的源码通过 `BuildTarget.ARCH` 选择原生或 WASM 后端。Linux 和 Android 共享库需要 Lin 0.11.1 的 [ELF 补丁](https://github.com/gmbytes/godot-lin/blob/main/framework/platforms/native/lin_0_11_1_elf.patch)。iOS 静态库使用 [Apple 补丁](https://github.com/gmbytes/godot-lin/blob/main/framework/platforms/apple/lin_0_11_1_apple.patch)，包括裸构建所需的 ARM64 内存复制与清零函数。在 godot-lin 主工程根目录运行 `just binding-all`，由工作区准备交叉编译器并检查所有目标。此命令不涉及设备安装或签名。

本仓库沿用 [Apache-2.0](LICENSE) 许可。
