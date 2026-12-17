set windows-shell := ["powershell.exe", "-NoLogo", "-NoProfile", "-NonInteractive", "-Command"]
set quiet

invoke := if os() == "windows" { "& " } else { "" }
lin := invoke + '"' + env("LIN", "lin") + '"'
godot := invoke + '"' + env("GODOT", "godot") + '"'
exe := if os() == "windows" { ".exe" } else { "" }

default:
    just --list

[windows]
_init:
    New-Item -ItemType Directory -Force -Path bin/api,bin/project/.godot | Out-Null

[unix]
_init:
    mkdir -p bin/api bin/project/.godot

# 两份接口描述由同一个 Godot 4.8 Standard 导出。
[working-directory: 'bin/api']
_dump: _init
    {{godot}} --headless --dump-extension-api --dump-gdextension-interface-json

_bindgen: _dump
    {{lin}} build tools/bindgen -o bin/bindgen{{exe}}

# 重新生成 Git 中的接口源码
generate: _bindgen
    {{invoke}}./bin/bindgen{{exe}} bin/api src write

# 比对生成结果，保持源码不变
check: _bindgen
    {{invoke}}./bin/bindgen{{exe}} bin/api src check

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
    $ErrorActionPreference = "Stop"; Copy-Item -Path tests/project/* -Destination bin/project -Force; [IO.File]::WriteAllText((Join-Path (Get-Location) 'bin/project/.godot/extension_list.cfg'), "res://probe.gdextension`n")
    $lines = {{godot}} --headless --path bin/project --quit-after 120; $code = $LASTEXITCODE; $lines; if ($code -ne 0 -or !($lines -match 'BINDING_PASS Windows') -or ($lines -match 'BINDING_FAIL|ERROR:')) { throw "Godot binding smoke failed" }
