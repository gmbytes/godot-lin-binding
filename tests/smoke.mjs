// Exercise the real Godot loader without editing the checked-in project.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const bin = path.join(root, 'bin')
const project = fs.mkdtempSync(path.join(bin, 'smoke_'))
try {
    const fixture = path.join(root, 'tests', 'project')
    for (const entry of fs.readdirSync(fixture, {withFileTypes:true})) {
        if (entry.isFile() && !entry.name.endsWith('.uid'))
            fs.copyFileSync(path.join(fixture, entry.name), path.join(project, entry.name))
    }
    fs.copyFileSync(path.join(bin, 'project', 'windows.dll'), path.join(project, 'windows.dll'))
    fs.mkdirSync(path.join(project, '.godot'))
    fs.writeFileSync(path.join(project, '.godot', 'extension_list.cfg'), 'res://probe.gdextension\n')
    const run = spawnSync(process.env.GODOT || 'godot', ['--headless', '--path', project, '--quit-after', '120'],
        {cwd:root, encoding:'utf8', windowsHide:true, timeout:60000})
    if (run.error) throw run.error
    const log = run.stdout + run.stderr
    process.stdout.write(log)
    assert.equal(run.status, 0)
    assert.match(log, /BINDING_PASS Windows/)
    assert.doesNotMatch(log, /BINDING_FAIL|ERROR:/)
} finally {
    await fs.promises.rm(project, {recursive:true, force:true, maxRetries:10, retryDelay:200})
}
