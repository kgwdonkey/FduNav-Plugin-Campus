const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')
const {mkdtempSync, readFileSync, mkdirSync, rmSync, writeFileSync} = require('node:fs')
const {createRequire} = require('node:module')
const {tmpdir} = require('node:os')
const {dirname, join, resolve} = require('node:path')
const {setTimeout: delay} = require('node:timers/promises')
const {unzipSync} = require('fflate')
const {providerFixture} = require('./data-fixtures.cjs')
const host = resolve(process.env.FDUNAV_ROOT || '../FduNav-Desktop')
const profilePrefix = join(tmpdir(), 'fdunav-campus-ui-')
const profile = process.env.CAMPUS_TEST_DIR

if (!process.versions.electron) {
    const electron = createRequire(join(host, 'package.json'))('electron')
    const dir = mkdtempSync(profilePrefix)
    const env = {...process.env, CAMPUS_TEST_DIR: dir}
    delete env.ELECTRON_RUN_AS_NODE
    try {
        execFileSync(electron, [__filename, '--user-data-dir=' + dir], {env, windowsHide: true, stdio: 'inherit', timeout: 85000})
    } finally {
        assert.equal(dirname(resolve(dir)), resolve(tmpdir()))
        assert.ok(resolve(dir).startsWith(resolve(profilePrefix)))
        rmSync(dir, {recursive: true, force: true, maxRetries: 10, retryDelay: 100})
    }
    return
}

assert.ok(profile.startsWith(profilePrefix))
const {app, BrowserWindow, protocol} = require('electron')
const archive = unzipSync(readFileSync('package.zip'))
const manifest = JSON.parse(Buffer.from(archive['plugin.json']).toString())
const tokens = readFileSync(join(host, 'src/renderer/src/styles/tokens.css'), 'utf8')
assert.deepEqual(manifest.dependencies, {'io.github.kgwdonkey.campus-vpn':'^1.1.0'})
const failures = []
const user = '20990000001'
let requests = 0
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND')
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.on('window-all-closed', () => {})
protocol.registerSchemesAsPrivileged([{scheme: 'fdunav-plugin',
    privileges: {standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true}}])

function handle(req) {
    const url = new URL(req.url)
    if (url.hostname === 'fixture.test') {
        if (url.pathname === '/read') return req.json().then(input => {
            try {
                requests++
                return new Response(providerFixture(input))
            } catch (error) {
                failures.push(error)
                return new Response('模拟接口失败', {status: 502})
            }
        })
        return new Response('<body style="margin:0"><iframe style="display:block;width:100%;height:100%;border:0"></iframe></body>',
            {headers: {'content-type': 'text/html'}})
    }
    const name = url.pathname.slice(1)
    if (url.hostname !== manifest.id || !Object.hasOwn(archive, name)) return new Response(null, {status: 404})
    const type = name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html'
    return new Response(archive[name], {headers: {'content-type': type + ';charset=utf-8',
        'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'"}})
}

function mount(manifest, tokens, user) {
    const frame = document.querySelector('iframe')
    const origin = 'fdunav-plugin://' + manifest.id
    const test = window.test = {logged: false, fault: '', aborts: 0, routes: [], links: [], invalidCall: false}
    const provider = 'io.github.kgwdonkey.campus-vpn'
    frame.onload = () => {
        const {port1, port2} = new MessageChannel()
        const send = message => port1.postMessage(message)
        test.login = logged => {
            test.logged = logged
            send({type: 'signal', name: 'host:account.changed', value: {status: logged ? 'signed-in' : 'signed-out'}})
        }
        test.theme = value => send({type: 'signal', name: 'host:theme.changed', value})
        test.routeChange = () => send({type:'signal',name:'public:' + provider + ':route.changed', value:{}})
        port1.onmessage = async ({data}) => {
            if (data.type !== 'request') return
            const [action, arg, payload, token] = data.args
            const respond = value => send({type: 'result', id: data.id, ok: true, value})
            const ok = data => respond({ok: true, data})
            if (action === 'auth.status' && arg === 'fudan-uis') return ok({signedIn: test.logged, account: test.logged ? user : null})
            if (action === 'preferences:get-messages') return ok({campus: '邯郸校区', educationLevel: 'undergraduate'})
            if (action === 'plugins:open-link') {test.links.push(arg); return ok()}
            if (data.method === 'cancel' && action === test.holdToken) {test.aborts++; return ok()}
            if (data.method === 'navigate') {
                test.routes.push(action)
                if (test.fault === 'noPage') return respond({ok:false,error:'未找到页面'})
                return ok()
            }
            if (data.method === 'call' && action === provider && arg === 'waitingForLogin' && !payload.length) {
                test.authChecks = (test.authChecks ?? 0) + 1
                const waiting = test.fault === 'slowLogin'
                if (waiting) test.fault = ''
                return ok(waiting)
            }
            if (data.method !== 'call' || action !== provider || arg !== 'readCampus' || typeof token !== 'string' ||
                !token || !Array.isArray(payload) || payload.length !== 1) {
                test.invalidCall = true
                return respond({ok: false, error: '意外请求'})
            }
            if (test.fault === 'noService') return respond({ok:false,error:'目标插件后台不可用。'})
            const [input] = payload
            if (test.fault === 'slowLogin' || test.fault === 'timeout') {
                return respond({ok:false, error:'插件请求超时。'})
            }
            if (test.fault === 'error') return respond({ok: false, error: '请重新登录。'})
            const res = await fetch('/read', {method: 'POST', body: JSON.stringify(input)})
            let body = await res.text()
            if (test.fault === 'empty') body = '{"e":0,"d":{"data":[]}}'
            if (test.fault === 'unmatched' && input.url.includes('/my-gpa/search?'))
                body = '{"data":[],"count":4,"majorCount":0}'
            if (test.fault === 'partial' && input.url.includes('/sheet/info/')) body = '不可用'
            const finish = () => ok({status: res.status, ok: res.ok, headers: {}, body})
            if (test.fault === 'hold') { test.holdToken = token; test.resume = finish }
            else finish()
        }
        frame.contentWindow.postMessage({
            type: 'fdunav:connect', apiVersion: 2, manifest, surface: 'plugin.campus',
            state: {}, theme: 'light', tokens, icons: {}, location: {path: '/', search: '', canGoBack: false, canGoForward: false}
        }, origin, [port2])
    }
    frame.src = origin + '/index.html'
}

async function run() {
    protocol.handle('fdunav-plugin', handle)
    const win = new BrowserWindow({show: false, useContentSize: true, width: 1080, height: 750,
        autoHideMenuBar: true, webPreferences: {offscreen: true, sandbox: true, backgroundThrottling: false}})
    const wc = win.webContents
    wc.on('console-message', detail => {
        if (detail.level === 'error') failures.push(new Error(detail.message))
    })
    const outside = script => wc.executeJavaScript(script)
    const inside = script => wc.mainFrame.frames[0]?.executeJavaScript(script)
    const contents = () => inside('document.body?.innerText || ""')
    async function wait(check, label) {
        const deadline = Date.now() + 4800
        do {
            if (failures.length) throw failures[0]
            if (await check()) return
            await delay(35)
        } while (Date.now() < deadline)
        assert.fail('等待 ' + label + ' 超时 ' + await contents())
    }
    const visible = name => wait(async () => (await contents())?.includes(name), name)
    const click = name => inside('Array.from(document.querySelectorAll("button")).find(b => b.innerText.trim() === '
        + JSON.stringify(name) + ' || b.getAttribute("aria-label") === ' + JSON.stringify(name) + ').click()')
    const choice = (name, value) => inside('(' + ((name, value) => {
        const field = Array.from(document.querySelectorAll('select')).find(s => s.closest('label').innerText.startsWith(name))
        field.value = value
        field.dispatchEvent(new Event('change', {bubbles:true}))
    }).toString() + ')(' + JSON.stringify(name) + ',' + JSON.stringify(value) + ')')
    async function snapshot(name) {
        await delay(230)
        assert.equal(await inside('document.documentElement.scrollWidth <= innerWidth'), true, '窗口溢出 ' + name)
        assert.ok(!(await contents()).includes(user))
        const image = await wc.capturePage()
        assert.ok(!image.isEmpty())
        mkdirSync('screenshots', {recursive: true})
        writeFileSync(join('screenshots', name + '.png'), image.toPNG())
    }
    await win.loadURL('fdunav-plugin://fixture.test/')
    await outside('(' + mount.toString() + ')(...' + JSON.stringify([manifest, tokens, user]) + ')')
    await visible('本地班表')
    assert.deepEqual(await inside('Array.from(document.querySelectorAll("nav button"), b => b.innerText.trim())'),
        ['校车', '空教室', '食堂', '寝室用电', '校园卡', '成绩排名'])
    const columns = () => inside('getComputedStyle(document.querySelector("nav")).gridTemplateColumns.split(" ").length')
    assert.equal(await columns(), 6)
    await click('工作日')
    await visible('上车点')
    await snapshot('bus-offline')
    await click('成绩排名')
    await visible('请登录复旦统一身份账号')
    assert.equal(requests, 0)
    await click('账号设置')
    await wait(() => outside('test.routes.at(-1) === "settings.account"'), '账号跳转')
    await click('校园网 VPN')
    await wait(() => outside('test.routes.at(-1) === "plugin.io.github.kgwdonkey.campus-vpn/network"'), '打开配套插件')
    await outside('test.fault = "noPage"')
    await click('校园网 VPN')
    await visible('校园网 VPN 页面不可用')
    await outside('test.fault = ""')
    await click('插件管理')
    await wait(() => outside('test.routes.at(-1) === "settings.plugins"'), '跳转插件管理')
    await outside('test.fault = "slowLogin"; test.login(true)')
    await visible('校方在线班表')
    assert.equal(await outside('test.authChecks'), 1)
    if (!(await contents()).includes('08:10')) await click('工作日')
    await visible('08:10')
    await visible('日月西路')
    await snapshot('bus')
    await click('官方时刻表 ↗')
    await click('调整公告 ↗')
    await wait(() => outside('test.links.length === 2'), '总务处链接')
    assert.ok(await outside('test.links.every(link => new URL(link).origin === "https://www.xyfw.fudan.edu.cn")'))
    await click('明天')
    await visible('校方在线班表')
    await click('工作日')
    await visible('08:10')
    await click('交换出发和到达站点')
    await visible('08:40')
    await click('节假日')
    await visible('08:40')
    await outside('test.fault = "timeout"')
    await click('刷新')
    await visible('未能获取在线校车班表')
    assert.equal(await outside('test.authChecks'), 2)
    await outside('test.fault = "empty"')
    await click('刷新')
    await visible('暂无车次')
    await outside('test.fault = "error"')
    await click('刷新')
    await visible('未能获取在线校车班表')
    await visible('本地班表')
    await click('空教室')
    await visible('请重新登录')
    await outside('test.fault = "noService"')
    await click('重试')
    await visible('校园网 VPN 插件服务不可用')
    await snapshot('connection-unavailable')
    await outside('test.fault = ""')
    await click('重试')
    await visible('匹配 2 间')
    await snapshot('rooms')
    await choice('空闲时段', '1')
    await visible('匹配 1 间')
    await choice('至', '4')
    await visible('HGD102')
    assert.ok(!(await contents()).includes('HGD101'))
    await choice('校区', '江湾')
    await visible('JA102')
    await click('食堂')
    await visible('张江餐厅')
    await snapshot('dining')
    await click('江湾')
    await visible('江湾一楼')
    assert.ok(!(await contents()).includes('张江餐厅'))
    await click('寝室用电')
    await visible('42.5')
    await visible('3.1')
    await snapshot('dorm')
    await click('校园卡')
    await visible('旦苑食堂')
    await snapshot('card')
    await click('下一页')
    await visible('北区食堂')
    await click('近 30 天')
    await visible('旦苑食堂')
    await click('成绩排名')
    await visible('数学分析')
    await visible('3.88')
    await outside('test.routeChange()')
    await visible('校园网连接已变化')
    assert.ok(!(await contents()).includes('3.88'))
    await click('重新查询')
    await visible('3.88')
    await visible('院系 4 人')
    await visible('同专业 3 人')
    await visible('前 50.00%')
    await visible('前 33.33%')
    assert.equal(await inside('document.querySelectorAll("details, summary").length'), 0)
    await snapshot('grades')
    await outside('test.fault = "unmatched"')
    await click('刷新')
    await visible('未能识别本人')
    await visible('院系 4 人')
    assert.ok(!(await contents()).includes('3.88'))
    assert.ok(!(await contents()).includes('专业排名'))
    await outside('test.fault = ""')
    await choice('学期', '42')
    await visible('暑期实践')
    await choice('学期', '41')
    await visible('本次查询未返回课程成绩')
    await choice('学期', 'all')
    await visible('数学分析')
    await click('研究生')
    await visible('高等统计')
    await click('隐藏数据')
    await visible('数据已隐藏')
    assert.ok(!(await contents()).includes('高等统计'))
    await outside('test.fault = "partial"')
    await click('重新查询')
    await visible('仅显示绩点排名')
    assert.ok(!(await contents()).includes('本次查询未返回课程成绩'))
    await outside('test.fault = ""; test.theme("dark")')
    await click('刷新')
    await visible('数学分析')
    await snapshot('grades-dark')
    win.setContentSize(380, 760)
    await wait(() => inside('innerWidth <= 380'), '窄屏')
    assert.equal(await columns(), 3)
    await snapshot('grades-narrow')
    await click('空教室')
    await visible('HGD102')
    await snapshot('rooms-narrow')
    await outside('test.fault = "hold"')
    await click('食堂')
    await wait(() => outside('!!test.resume'), '挂起请求')
    await visible('正在查询')
    await outside('test.login(false)')
    await visible('本地班表')
    await wait(() => outside('test.aborts > 0'), '退出账号时取消请求')
    await outside('test.resume()')
    await delay(150)
    assert.ok(!(await contents()).includes('张江餐厅'))
    assert.equal(await outside('test.invalidCall'), false)
    const initialCount = requests
    await win.loadURL('fdunav-plugin://fixture.test/unsupported')
    await outside('(' + mount.toString() + ')(...' + JSON.stringify([{...manifest, dependencies: undefined}, tokens, user]) + ')')
    await visible('未检测到配套依赖')
    assert.equal(requests, initialCount)
    assert.equal(failures.length, 0)
    console.log('PASS API 2, 6 services, error/empty/partial, account switch, privacy, dark/narrow, service availability, navigation, cancellation, injected requests:', requests)
    win.destroy()
}
app.whenReady().then(run).then(() => app.exit(0)).catch(error => {
    console.error(error)
    app.exit(1)
})
