import {readFileSync, mkdirSync, writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import {build} from 'esbuild'
import {unzipSync, zipSync} from 'fflate'
import assert from 'node:assert/strict'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const host = resolve(process.env.FDUNAV_ROOT || join(root, '../FduNav-Desktop'))
const source = join(host, 'src')
const dist = join(root, 'dist')
const read = name => readFileSync(join(root, name))
const manifest = JSON.parse(read('plugin.json'))
assert.equal(manifest.version, JSON.parse(read('package.json')).version)
assert.equal(manifest.apiVersion, 2)
const providerId = 'io.github.kgwdonkey.campus-vpn'
assert.deepEqual(manifest.dependencies, {[providerId]: '^1.1.0'})
const config = join(root, 'node_modules/.campus-tsconfig.json')
writeFileSync(config, JSON.stringify({
    extends: join(root, 'tsconfig.json'),
    compilerOptions: {paths: {'@host/*': [join(source, '*')]}}
}))
execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', config],
    {stdio: 'inherit', windowsHide: true})
if (process.argv.includes('--typecheck')) process.exit(0)

const validator = await build({
    stdin: {
        contents: "export {parsePluginManifest} from './main/plugin-manifest'; export {validateArchive} from './main/plugin-archive'; export {dependencyOrder} from './main/plugin-dependencies'",
        resolveDir: source
    }, bundle: true, platform: 'node', format: 'cjs', write: false, target: 'node24'
})
const validatorPath = join(root, 'node_modules/.campus-manifest.cjs')
writeFileSync(validatorPath, validator.outputFiles[0].contents)
const {parsePluginManifest, validateArchive, dependencyOrder} = createRequire(import.meta.url)(validatorPath)
const consumer = {manifest: parsePluginManifest(manifest), enabled: true}
assert.deepEqual(consumer.manifest.dependencies, manifest.dependencies)
const provider = (version, enabled = true) => ({
    manifest: parsePluginManifest({id: providerId, name: '校园网 VPN', version, apiVersion: 2, main: 'main.js'}),
    enabled
})
for (const entries of [[], [provider('1.0.0')], [provider('1.1.0', false)], [provider('2.0.0')]]) {
    assert.throws(() => dependencyOrder([consumer, ...entries]), /需要已启用/)
}
assert.deepEqual(dependencyOrder([consumer, provider('1.1.0')]).map(item => item.id), [providerId, manifest.id])

mkdirSync(dist, {recursive: true})
const assets = ['plugin.json', 'index.html', 'LICENSE', 'NOTICE.md']
for (const name of assets) writeFileSync(join(dist, name), read(name))
const dependencies = JSON.parse(read('package-lock.json')).packages
const licenses = Object.entries(dependencies).filter(([key, info]) => key && !info.dev).map(([key, info]) =>
    key.split('/').pop() + ' ' + info.version + '\n\n' + read(join(key, 'LICENSE')).toString().trim())
writeFileSync(join(dist, 'THIRD-PARTY-LICENSES.txt'), licenses.join('\n\n' + '-'.repeat(72) + '\n\n') + '\n')
await build({
    absWorkingDir: root,
    entryPoints: ['src/index.tsx'],
    bundle: true,
    alias: {'@host': source},
    platform: 'browser',
    format: 'iife',
    target: 'chrome134',
    minify: true,
    legalComments: 'inline',
    outfile: join(dist, 'campus.js')
})
if (process.argv.includes('--package')) {
    const entries = Object.fromEntries([...assets, 'THIRD-PARTY-LICENSES.txt', 'campus.js', 'campus.css'].map(
        name => [name, readFileSync(join(dist, name))]))
    const bytes = Buffer.from(zipSync(entries, {level: 9, mtime: new Date(2025, 0, 1)}))
    await validateArchive(bytes, () => {})
    const copy = unzipSync(bytes)
    for (const [name, data] of Object.entries(entries)) assert.ok(data.equals(copy[name]))
    writeFileSync(join(root, 'package.zip'), bytes)
    console.log('package.zip', bytes.length, 'bytes')
}
