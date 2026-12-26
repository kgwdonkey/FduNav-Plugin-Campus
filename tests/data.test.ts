import {test} from 'node:test'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {createRequire} from 'node:module'
import {unlinkSync} from 'node:fs'
import {build} from 'esbuild'
import {fixture} from './data-fixtures.cjs'
import {buildings, departureStop, loadBus, loadCard, loadClassrooms, loadDining, loadDorm, loadGrades, loadShuttle} from '../src/data/index.ts'
import type {Sessions} from '../src/data/types.ts'
import {roomView} from '../src/room-filter.ts'

type Input = Parameters<Sessions['fetch']>[0]
const username = '20990000001'
const grades = {graduate: false, username}
const date = '2026-12-23'
const rooms = {building: 'HGX', date}
const card = {start: '2026-11-23', end: date, page: 1}

function mock(handler: (request: Input) => string = fixture) {
    const requests: Input[] = []
    const sessions: Sessions = {
        async fetch(input) {
            requests.push(input)
            return {ok: true, data: {ok: true, status: 200, body: handler(input), headers: {}}}
        }
    }
    return {sessions, requests}
}

const replace = (fragment: string, data: string) => mock(input => input.url.includes(fragment) ? data : fixture(input)).sessions

test('六项查询通过配套宿主 CampusReader 处理离线响应，验证只读路径与脱敏', async t => {
    const host = process.env.FDUNAV_ROOT || resolve(import.meta.dirname, '../../FduNav-Desktop')
    const outfile = resolve(import.meta.dirname, '../node_modules/.campus-reader-' + process.pid + '.cjs')
    await build({
        entryPoints: [resolve(host, 'src/main/campus-reader.ts')], outfile, bundle: true,
        platform: 'node', format: 'cjs', target: 'node24',
        plugins: [{
            name: 'isolated-electron',
            setup(builder) {
                builder.onResolve({filter: /^electron$/}, () => ({path: 'electron', namespace: 'isolation'}))
                builder.onLoad({filter: /.*/, namespace: 'isolation'}, () => ({
                    contents: 'export const session = null, BrowserWindow = null, net = null'
                }))
            }
        }]
    })
    t.after(() => unlinkSync(outfile))
    const {CampusReader} = createRequire(import.meta.url)(outfile)
    const requests: Input[] = []
    const transport: Input[] = []
    let hasMeta = true
    const reader = new CampusReader({
        getState: () => ({username}),
        vpn: {
            generation: 0,
            bindRoute() { return this.request },
            request: async (url: string, options: Input) => {
                const request = {...options, url}
                transport.push(request)
                if (url.endsWith('/consume/index')) return new Response(hasMeta ? '<meta name="_csrf" content="demo_form_value">' : '')
                if (url.endsWith('/course-table') || url.includes('/sheet/semester-index/'))
                    return new Response('<aside>fixture-private-data</aside>' + fixture(request))
                if (url.endsWith('/fudanelec/wap/default/info')) {
                    const data = JSON.parse(fixture(request))
                    data.d.realname = 'fixture-private-data'
                    return Response.json(data)
                }
                if (url.includes('/my-gpa/search?')) {
                    const data = JSON.parse(fixture(request))
                    Object.assign(data.data[1], {code: '20990000002', name: '示例乙', gpa: 3.97, credit: 29.5})
                    return Response.json(data)
                }
                return new Response(fixture(request))
            }
        }
    })
    t.after(() => reader.dispose())
    const sessions: Sessions = {
        async fetch(input) {
            requests.push(input)
            const data = await reader.query(input, {}, new AbortController().signal)
            assert.doesNotMatch(data.body, /demo_form_value|20990000002|示例乙|fixture-private-data/)
            if (input.url.includes('/my-gpa/search?')) {
                const stats = JSON.parse(data.body)
                assert.equal(stats.count, 4)
                assert.equal(stats.majorCount, 3)
                assert.equal(stats.data.length, 1)
                assert.doesNotMatch(data.body, /3\.97|29\.5|统计/)
            }
            return {ok: true, data}
        }
    }
    const undergrad = await loadGrades(sessions, grades)
    assert.deepEqual(undergrad.warnings, [])
    assert.equal(undergrad.rankings.find(item => item.self)?.rank, 2)
    assert.equal(undergrad.rankings.length, 1)
    assert.equal(undergrad.rankings[0].percentile, '50.00%')
    assert.equal(undergrad.rankings[0].majorPercentile, '33.33%')
    assert.equal(undergrad.rankingCount, 4)
    assert.equal(undergrad.majorCount, 3)
    assert.deepEqual((await loadGrades(sessions, {...grades, semester: 'all'})).warnings, [])
    assert.equal((await loadGrades(sessions, {graduate: true})).scores.length, 1)
    await loadBus(sessions, {holiday: false})
    await loadClassrooms(sessions, rooms)
    await loadDining(sessions)
    assert.deepEqual((await loadDorm(sessions, 2)).warnings, [])
    assert.equal((await loadCard(sessions, card)).pages, 2)
    assert.equal(transport.filter(r => r.url.endsWith('/consume/index')).length, 1)
    const payment = transport.at(-1)!
    assert.equal(new URLSearchParams(String(payment.body)).get('_csrf'), 'demo_form_value')
    assert.ok(transport.some(r => new URL(r.url).pathname === '/daystatus.asp' && new URL(r.url).hostname !== 'classroom.campus.invalid'))
    hasMeta = false
    await assert.rejects(loadCard(sessions, card), /校园卡验证/)
    assert.equal(transport.filter(r => r.url.endsWith('/consume/query')).length, 1)
    for (const request of requests) {
        assert.equal(request.auth, 'fudan-uis')
        assert.equal(request.campus, true)
        assert.equal(request.headers, undefined)
        assert.equal(request.responseType, 'text')
        assert.equal(new URL(request.url).protocol, 'https:')
        if (request.method === 'POST') assert.equal(typeof request.body, 'string')
        else assert.equal(request.body, undefined)
    }
})

test('本科默认学期、补充暑期、通过制和 GPA 并列排名', async () => {
    const {sessions, requests} = mock()
    const result = await loadGrades(sessions, grades)
    assert.equal(result.semester, '43')
    assert.deepEqual(result.semesters.map(t => t.id), ['43', '42', '41'])
    assert.equal(result.scores[0].code, 'MATH1001.01')
    assert.equal(result.scores[1].name, 'Academic English')
    assert.equal(result.scores[1].grade, 'P')
    assert.equal(result.scores[1].gp, '')
    assert.equal(result.rankings.length, 1)
    assert.equal(result.rankingCount, 4)
    assert.equal(result.majorCount, 3)
    assert.equal(result.rankings[0].majorRank, 1)
    assert.equal(result.rankings[0].percentile, '50.00%')
    assert.equal(result.rankings.find(row => row.self)?.majorPercentile, '33.33%')
    assert.ok(!JSON.stringify(result).includes(username))
    assert.ok(requests.at(-1)?.url.endsWith('studentAssoc=71234&grade=2099&departmentAssoc=27&majorAssoc='))
    assert.equal((await loadGrades(sessions, {...grades, semester: '42'})).scores[0].name, '暑期实践')
    assert.deepEqual((await loadGrades(sessions, {...grades, semester: '41'})).scores, [])
    const onlySummer = replace('/sheet/semester-index', '<select id="semester"><option value="42">暑期</option></select>')
    const merged = await loadGrades(onlySummer, grades)
    assert.deepEqual(merged.semesters.map(t => t.id), ['43', '42', '41'])
    assert.equal(merged.semester, '43')
})

test('出现空排名、空课表学期和不可用排名时，保留可用成绩', async () => {
    const blank = await loadGrades(replace('/my-gpa/search?', '{"data":[]}'), grades)
    assert.deepEqual(blank.rankings, [])
    assert.equal(blank.scores.length, 2)
    const sheets = await loadGrades(replace('/sheet/semester-index', '<select/>'), grades)
    assert.deepEqual(sheets.semesters.map(row => row.id), ['43', '41'])
    assert.equal(sheets.warnings.length, 1)
    const unavailable = await loadGrades(replace('/my-gpa/search?', '服务不可用'), grades)
    assert.ok(unavailable.warnings[0].includes('绩点'))
    assert.equal(unavailable.scores.length, 2)
    const missing = await loadGrades(replace('/sheet/info/', 'not-json'), grades)
    assert.equal(missing.rankings.length, 1)
    assert.equal(missing.scoreUnavailable, true)
    assert.ok(missing.warnings[0].includes('成绩查询失败'))
})

test('旧版响应只保留本人和统计量，不向界面提供他人信息', async () => {
    const ranks = JSON.stringify({data: [
        {code: username, name: '示例甲', credit: 4.5, major: '中文', gpa: 4, ranking: 1},
        {code: '20990000002', name: '示例乙', credit: 2.5, major: '新闻', gpa: 2.9, ranking: null}
    ]})
    const result = await loadGrades(replace('/my-gpa/search?', ranks), grades)
    assert.doesNotMatch(JSON.stringify(result), /示例[甲乙]|2099000000[12]|新闻|2\.9|2\.5/)
    assert.equal(result.rankings.length, 1)
    assert.equal(result.rankingCount, 2)
    assert.equal(result.majorCount, 1)
    assert.equal(result.rankings[0].credits, '4.5')
})

test('汇总响应按并列首位计算百分比，仅显示本人和参加统计的人数', async () => {
    const item = {code: username, grade: '2099', major: '物理', department: '示例院系',
        gpa: 3.72, credit: 46.5, ranking: 7, ordinal: 5, majorRank: 3, majorOrdinal: 2}
    const fetch = (data: unknown[]) => loadGrades(replace('/my-gpa/search?',
        JSON.stringify({data, count: 100, majorCount: 20})), grades)
    const result = await fetch([item])
    assert.equal(result.rankingCount, 100)
    assert.equal(result.majorCount, 20)
    assert.deepEqual(result.rankings, [{
        self: true, year: '2099', major: '物理', department: '示例院系', gpa: '3.72', credits: '46.5',
        rank: 7, percentile: '5.00%', majorRank: 3, majorPercentile: '10.00%'
    }])
    const none = await fetch([{...item, ranking: null, majorRank: null}])
    assert.equal(none.rankings[0].percentile, '')
    assert.equal(none.rankings[0].majorPercentile, '')
    const invalid = await fetch([{...item, ordinal: 101, majorOrdinal: 0}])
    assert.equal(invalid.rankings[0].percentile, '')
    assert.equal(invalid.rankings[0].majorPercentile, '')
})

test('本人未匹配或出现重复匹配时不推断身份，保留人数与本人成绩', async () => {
    const row = {code: username, department: '仅供测试', gpa: 3.66, ranking: 9}
    for (const body of [{count: 10, majorCount: 0, data: []}, {data: [{...row, code: ''}]}, {data: [row, row]}]) {
        const result = await loadGrades(replace('/my-gpa/search?', JSON.stringify(body)), grades)
        assert.deepEqual(result.rankings, [])
        assert.ok(result.rankingCount)
        assert.equal(result.majorCount, 0)
        assert.ok(result.warnings.some(w => w.includes('未能识别本人')))
        assert.doesNotMatch(JSON.stringify(result), /仅供测试|3\.66/)
        assert.equal(result.scores.length, 2)
    }
})

test('门户历年成绩分页、短学期与教务系统失效后的独立兜底', async () => {
    const {sessions, requests} = mock(input => {
        if (!input.url.includes('bks_xx_cj')) return fixture(input)
        const start = Number(new URLSearchParams(String(input.body)).get('start'))
        return JSON.stringify({recordsFiltered: 101, data: Array.from({length: start ? 1 : 100}, (_, index) =>
            ['DEMO' + (start + index), '2026', '2026 暑期', '综合实验', 0.5, 'P', 0])})
    })
    const result = await loadGrades(sessions, {...grades, semester: 'all'})
    assert.equal(result.scores.length, 101)
    assert.equal(result.scores[100].code, 'DEMO100')
    assert.equal(result.scores[100].gp, '')
    assert.ok(requests.some(r => r.body === 'start=100&length=100'))
    const fallback = await loadGrades(replace('/course-table', '<title>登录</title>'), grades)
    assert.equal(fallback.semester, 'all')
    assert.equal(fallback.scores[0].credits, '4')
    assert.equal(fallback.warnings.length, 1)
    assert.deepEqual(fallback.rankings, [])
})

test('研究生使用研究生登录入口，不请求本科及院系排名', async () => {
    const {sessions, requests} = mock()
    const result = await loadGrades(sessions, {graduate: true})
    assert.equal(requests.length, 2)
    assert.ok(requests[0].url.endsWith('/*default/index.do'))
    assert.ok(requests[1].url.endsWith('/jdjscjcx.do'))
    assert.deepEqual(result.scores[0], {
        code: 'STAT900', name: '高等统计', type: '学位课', credits: '2', grade: 'A-', gp: '3.7', term: ''
    })
    assert.deepEqual(result.rankings, [])
    await assert.rejects(loadGrades(replace('jdjscjcx', '{"code":"2"}'), {graduate: true}), /研究生/)
})

test('非法学期、楼宇、日期及页码在发起请求前被拦截', async () => {
    const {sessions, requests} = mock()
    await assert.rejects(loadGrades(sessions, {...grades, semester: '43&studentAssoc=2'}))
    await assert.rejects(loadClassrooms(sessions, {...rooms, date: '2026-02-29'}))
    await assert.rejects(loadClassrooms(sessions, {...rooms, building: 'HGX&c=test'}))
    await assert.rejects(loadCard(sessions, {...card, start: '2026-10-01'}))
    await assert.rejects(loadCard(sessions, {...card, start: '2026-12-24'}))
    await assert.rejects(loadCard(sessions, {...card, page: -1}))
    await assert.rejects(loadDorm(sessions, 0))
    assert.equal(requests.length, 0)
})

test('空教室按四校区十二栋楼查询，识别非标准 JSON、容量及 13 个节次', async () => {
    const {sessions, requests} = mock()
    assert.equal(buildings.length, 12)
    assert.equal(new Set(buildings.map(b => b.campus)).size, 4)
    for (const {code} of buildings) {
        const [first, second] = await loadClassrooms(sessions, {building: code, date})
        assert.equal(first.name, code + '101')
        assert.equal(first.seats, 90)
        assert.equal(first.busy.length, 13)
        assert.deepEqual(first.busy.slice(0, 4), [true, true, true, false])
        assert.equal(second.seats, 120)
        assert.ok(second.busy.every(slot => !slot))
    }
    assert.equal(requests.length, 24)
    assert.ok(requests.every(r => new URL(r.url).hostname === 'classroom.campus.invalid'))
})

test('容量也有背景色时，首列只用于容量，14 个时段完整保留', async () => {
    const cell = (value: string) => '<td style="background-color:white">' + value + '</td>'
    const page = [61, 62].map(id =>
        '<tr id="r' + id + '"><td><img id="c' + id + '"></td>' +
        cell('<div><b>' + (id === 61 ? 86 : 122) + '</b></div>') +
        Array.from({length: 14}, (_, i) => cell(
            id === 61 && i === 13 ? '<div><table><tr><td>晚课</td></tr></table></div>' :
            id === 62 && i === 0 ? '<span>课程</span>' : '&nbsp;')).join('') + '</tr>').join('')
    const data = await loadClassrooms(replace('/?b=', page), rooms)
    assert.deepEqual(data.map(room => room.seats), [86, 122])
    assert.deepEqual(data[0].busy, [...Array(13).fill(false), true])
    assert.deepEqual(data[1].busy, [true, ...Array(13).fill(false)])
    assert.deepEqual(roomView(data, 1, 1, '').rooms, [data[0]])
    assert.deepEqual(roomView(data, 13, 14, '').rooms, [data[1]])
    assert.deepEqual(roomView(data, 0, 0, '100').rooms, [data[1]])
    assert.deepEqual(roomView(data, 14, 14, '').slots.at(-1), ['14', '第 14 节'])
    await assert.rejects(loadClassrooms(replace('/?b=', page.replace('86', '课程')), rooms), /容量/)
})

test('容量单独显示时，完整保留 13、14 节，缺失的节次不参与空闲判断', async () => {
    const page = [61, 62].map(id => '<tr id="r' + id + '"><td id="c' + id + '">90</td>' +
        Array.from({length: id === 61 ? 13 : 14}, (_, i) =>
            '<td style="background-color: white">' + (i === 0 ? '123' : '') + '</td>').join('') + '</tr>').join('')
    const data = await loadClassrooms(replace('/?b=', page), rooms)
    assert.deepEqual(data.map(r => r.busy.length), [13, 14])
    assert.ok(data.every(room => room.seats === 90 && room.busy[0]))
    assert.deepEqual(roomView(data, 14, 14, '').rooms, [data[1]])
    assert.equal(roomView([data[0]], 14, 14, '').first, 0)
    assert.equal(roomView([data[0]], 12, 14, '').last, 13)
})

test('空教室不将数据缺行、缺节或登录页显示为空闲', async () => {
    assert.deepEqual(await loadClassrooms(replace('/daystatus', '{"status":[]}'), rooms), [])
    await assert.rejects(loadClassrooms(replace('/?b=', '<p>校内</p>'), rooms), /不一致/)
    await assert.rejects(loadClassrooms(replace('/?b=', '<div id="c61"></div>'), rooms), /节次/)
    await assert.rejects(loadClassrooms(replace('/daystatus', '<input type=password>'), rooms), /身份验证/)
})

test('寝室余额、零用量、翻页及两个来源的独立异常', async () => {
    const {sessions, requests} = mock()
    const data = await loadDorm(sessions, 2)
    assert.equal(data.available, '42.5')
    assert.equal(data.history[1].amount, '0')
    assert.equal(data.hasMore, false)
    assert.equal(requests[1].body, 'draw=2&start=30&length=30')
    const noCurrent = await loadDorm(replace('/fudanelec/', '{"e":1}'))
    assert.equal(noCurrent.history.length, 3)
    assert.equal(noCurrent.warnings.length, 1)
    const noHistory = await loadDorm(replace('/data_tables/', '{}'))
    assert.equal(noHistory.used, '110.3')
    assert.equal(noHistory.warnings.length, 1)
    assert.equal(noHistory.historyUnavailable, true)
    await assert.rejects(loadDorm(mock(() => '{}').sessions))
})

test('校园卡查询使用宿主会话占位符及只读指定表单，分页和金额保留原方向', async () => {
    const {sessions, requests} = mock()
    const data = await loadCard(sessions, {...card, page: 2})
    assert.equal(data.pages, 2)
    assert.deepEqual(data.records, [{time: date + ' 12:08:09', type: '消费', location: '北区食堂', payment: '-12.50'}])
    assert.deepEqual(requests.map(r => r.method), ['GET', 'POST'])
    assert.deepEqual(Object.fromEntries(new URLSearchParams(String(requests[1].body))), {
        aaxmlrequest: 'true', pageNo: '2', tabNo: '1', 'pager.offset': '10', tradename: '',
        starttime: card.start, endtime: card.end, timetype: '1', _tradedirect: 'on', _csrf: 'session'
    })
    const plus = await loadCard(mock(r => fixture(r).replace('-12.50', '￥+105.00元')).sessions, card)
    assert.equal(plus.records[0].payment, '+105.00')
    const recharge = await loadCard(mock(r => fixture(r).replace('消费', '充值').replace('-12.50', '32.00')).sessions, card)
    assert.equal(recharge.records[0].payment, '+32.00')
    const unsigned = await loadCard(mock(r => fixture(r).replace('-12.50', '12.50')).sessions, card)
    assert.equal(unsigned.records[0].payment, '-12.50')
    await assert.rejects(loadCard(sessions, {...card, page: 3}), /页数/)
})

test('校园卡不会将异常页当成空交易', async () => {
    await assert.rejects(loadCard(replace('/consume/query', '<error/>'), card), /格式/)
    assert.deepEqual((await loadCard(replace('/consume/query', '<![CDATA[暂无交易记录]]>'), card)).records, [])
})

test('食堂识别四个校区、校方转义换行、峰值和零刷卡', async () => {
    const data = await loadDining(mock().sessions)
    assert.deepEqual([...new Set(data.map(r => r.campus))], ['邯郸', '枫林', '江湾', '张江'])
    assert.deepEqual(data[0], {campus: '邯郸', hall: '北区食堂', name: '北区 · 一楼', current: 12, peak: 100})
    assert.equal(data[1].current, 0)
    assert.equal(data[1].hall, '南苑食堂')
})

test('食堂支持四区同名档口、显式校区和额外 ID 列，空校区不造成后续错位', async () => {
    const list = (text: string) => loadDining(mock(() => '<script>' + text + '</script>').sessions)
    const byOrder = await list('["一楼"],[1],[90],[],[],[],["一楼"],[3],[90],["一楼"],[5],[90]')
    assert.deepEqual(byOrder.map(row => [row.campus, row.current]), [['邯郸', 1], ['江湾', 3], ['张江', 5]])
    const mixed = await list('halls=["旦苑一楼","张江一楼","江湾二楼","枫林一楼"];diningIds=[17,18,19,20];current=[5,3,2,1];peak=[7,8,9,10]')
    assert.deepEqual(mixed.map(row => row.campus), ['邯郸', '张江', '江湾', '枫林'])
    assert.deepEqual(mixed.map(row => row.current), [5, 3, 2, 1])
    await assert.rejects(list('["北区一楼"],[2],[3],["北区一楼"],[1],[3]'))
})

test('食堂拒绝非标量脚本、冲突数据和开放时段外响应', async () => {
    for (const html of [
        '<script>name=["旦苑"];cur=[1+2];peak=[5]</script>',
        '<script>name=["旦苑"];cur=[6];peak=[5]</script>',
        '<script>name=["旦苑"];cur=[1,2];peak=[5]</script>',
        '<script>name=["旦苑"];ids=[1];other=[5]</script>'
    ]) await assert.rejects(loadDining(mock(() => html).sessions))
    await assert.rejects(loadDining(mock(() => '仅在用餐时段开放').sessions), /开放时段/)
})

test('校车工作日、节假日、双向及单边发车时间', async () => {
    const {sessions, requests} = mock()
    const list = await loadBus(sessions, {holiday: true})
    assert.deepEqual(list.map(row => row.direction), ['↔', '←', '→'])
    assert.equal(list[0].startTime, '08:10')
    assert.equal(list[1].endTime, '11:00')
    assert.ok(list.every(row => row.holiday))
    assert.ok((await loadBus(sessions, {holiday: false})).every(row => !row.holiday))
    assert.deepEqual(requests.map(r => r.body), ['holiday=1', 'holiday=0'])
    await assert.rejects(loadBus(mock(r => fixture(r).replace('08.10', '08:60')).sessions, {holiday: false}), /时刻/)
})

test('班表在线成功即使用校方数据，空列表不补入旧班次，未登录时不访问学校', async () => {
    const {sessions, requests} = mock()
    const online = await loadShuttle(sessions, {date, mode: '今天'})
    assert.equal(online.rows.length, 3)
    assert.equal(online.source, '校方在线班表')
    assert.equal(online.predict, true)
    const empty = await loadShuttle(mock(() => '{"d":{"data":[]}}').sessions, {date, mode: '今天'})
    assert.equal(empty.rows.length, 0)
    assert.equal(empty.source, '校方在线班表')
    const offline = await loadShuttle(sessions, {date, mode: '今天', offline: true})
    assert.match(offline.notice, /未登录/)
    assert.equal(offline.source, '本地班表 · 2026 秋季')
    assert.equal(requests.length, 1)
    const refused = await loadShuttle(mock(() => '<title>登录</title>').sessions, {date, mode: '今天'})
    assert.match(refused.notice, /未能获取在线校车班表.*登录/)
    assert.equal(refused.rows.length, offline.rows.length)
})

test('本地班表应用 12 月 19 日生效的双向调整，十二条方向覆盖七个上车点', async () => {
    const local = (date: string, mode: string) => loadShuttle(mock().sessions, {date, mode, offline: true})
    assert.equal((await local('2026-12-18', '工作日')).rows.length, 183)
    assert.equal((await local('2026-12-18', '节假日')).rows.length, 43)
    const work = await local(date, '工作日')
    assert.equal(work.predict, false)
    assert.equal(work.rows.length, 181)
    assert.ok(!work.rows.some(row => row.start === '张江' && row.end === '枫林' && row.startTime === '08:30'))
    assert.ok(!work.rows.some(row => row.start === '枫林' && row.end === '张江' && row.startTime === '22:00'))
    assert.equal(new Set(work.rows.map(row => row.start + row.end)).size, 12)
    const sites = new Set(work.rows.map(row => departureStop(row.start, row.end)))
    assert.ok(!sites.has(''))
    assert.equal(sites.size, 7)
    const weekend = await local('2026-12-18', '明天')
    assert.equal(weekend.date, '2026-12-19')
    assert.equal(weekend.rows.length, 42)
    const route = (from: string, to: string) => weekend.rows.filter(r => r.start === from && r.end === to).map(r => r.startTime)
    assert.deepEqual(route('枫林', '张江'), ['08:30', '16:00'])
    assert.deepEqual(route('张江', '枫林'), ['11:00', '17:00'])
    assert.notEqual(departureStop('张江校区', '枫林校区'), departureStop('枫林校区', '张江校区'))
})

test('本地班表在有效期外或专项假期禁用自动预测，保留常规表参考', async () => {
    const local = (date: string, mode = '今天') => loadShuttle(mock().sessions, {date, mode, offline: true})
    assert.equal((await local('2026-09-20')).holiday, false)
    assert.equal((await local('2027-01-09')).predict, true)
    const expired = await local('2027-01-09', '明天')
    assert.equal(expired.rows.length, 0)
    assert.equal(expired.predict, false)
    assert.match(expired.notice, /2027-01-09/)
    assert.equal((await local('2027-02-10', '工作日')).rows.length, 181)
    assert.equal((await local('2027-01-01')).predict, false)
    const limited = await local('2026-11-21')
    assert.ok(limited.rows.every(r => ![r.start, r.end].includes('邯郸') || r.startTime >= '12:00'))
})

test('SDK 失败、拒绝访问、过大响应不进入解析器', async () => {
    const denied: Sessions = {fetch: async () => ({ok: false, error: '未授权'})}
    await assert.rejects(loadDining(denied), /未授权/)
    const refused: Sessions = {fetch: async () => ({ok: true, data: {ok: false, status: 403, headers: {}, body: ''}})}
    await assert.rejects(loadDining(refused), /没有访问权限/)
    await assert.rejects(loadDining(mock(() => 'x'.repeat(8 * 1024 * 1024 + 1)).sessions), /格式/)
})
