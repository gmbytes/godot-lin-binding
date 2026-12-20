set windows-shell := ["cmd.exe", "/d", "/c"]
set quiet
export LIN_TOOLCHAIN := 'local'

# Windows 通过环境变量交给 cmd 单次展开，保留可执行文件路径中的空格。
export _LIN_TOOL := '"' + env("LIN", "lin") + '"'
export _GODOT_TOOL := '"' + env("GODOT", "godot") + '"'
lin := if os() == "windows" { "%_LIN_TOOL%" } else { quote(env("LIN", "lin")) }
godot := if os() == "windows" { "%_GODOT_TOOL%" } else { quote(env("GODOT", "godot")) }
exe := if os() == "windows" { ".exe" } else { "" }
bindgen := if os() == "windows" { 'bin\bindgen.exe' } else { './bin/bindgen' }

default:
    just --list

[windows]
_init:
    {{if path_exists('bin/api') == 'true' { '' } else { 'mkdir bin\api' } }}
    {{if path_exists('bin/project') == 'true' { '' } else { 'mkdir bin\project' } }}

[unix]
_init:
    mkdir -p bin/api bin/project

# 两份接口描述由同一个 Godot 4.8 Standard 导出。
[working-directory: 'bin/api']
_dump: _init
    {{godot}} --headless --dump-extension-api --dump-gdextension-interface-json

_bindgen: _dump
    {{lin}} build tools/bindgen -o bin/bindgen{{exe}}

# 重新生成 Git 中的接口源码
generate: _bindgen
    {{bindgen}} bin/api src write

# 比对生成结果，保持源码不变
check: _bindgen
    {{bindgen}} bin/api src check

# 无需安装 Godot，检查绑定包并以无运行时模式编译两个后端
test: _init
    {{lin}} test tools/bindgen
    {{lin}} check . --bare --deny-warnings
    {{lin}} build tests/probe --bare --shared --no-cache --target x86_64-windows -o bin/project/windows.dll
    {{lin}} build tests/probe --bare --shared --no-cache --target wasm32-none -o bin/probe.wasm

# 在 Node.js 中检查 WASM 导入、UTF-8 和命令参数
test-web: test
    node tests/web.mjs

# 隔离所有手写字符串便利接口，裸链接生成的全部公开方法
nogc: _init
    node tests/nogc.mjs

# 用独立副本测试不兼容的引擎接口、失效的生成物和无 GC 约束
compat: check
    node tests/compat.mjs

# 用 Windows x64 Godot 4.8 启动隔离验证工程
[windows]
smoke: check test
    node tests/smoke.mjs
