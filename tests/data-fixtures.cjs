function fixture({url, body}) {
    const {pathname, searchParams} = new URL(url)
    const params = new URLSearchParams(body)
    if (pathname.endsWith('/course-table')) {
        return '<select id="allSemesters"><option value="43" selected>2026 秋</option><option value="41">2026 春</option></select>'
    }
    if (pathname.endsWith('/print-data')) return JSON.stringify({studentTableVms: [{id: 71234}]})
    if (pathname.includes('/sheet/semester-index/')) return '<select id="semester"><option value="">全部</option>' +
        '<option value="43">2026–2027 学年 秋</option><option value="42">2025–2026 学年 暑</option>' +
        '<option value="41">2025–2026 学年 春</option></select>'
    if (pathname.includes('/sheet/info/')) {
        return JSON.stringify({semesterId2studentGrades: {
            '43': [
                {lessonCode: 'MATH1001.01', courseName: '数学分析', courseModuleTypeName: '专业必修', gaGrade: 'A', gp: 4, credit: 4},
                {courseCode: 'LANG2001', courseNameEn: 'Academic English', courseType: '通识', gaGrade: 'P', gp: null, credit: 2}
            ],
            '42': [{courseCode: 'SUM1001', courseName: '暑期实践', gaGrade: 'P', gp: null, credit: 1}],
            '41': []
        }})
    }
    if (pathname.includes('/my-gpa/search-index/')) {
        return '<input name="grade" value="2099"><input name="departmentAssoc" value="27">'
    }
    if (pathname.endsWith('/my-gpa/search')) return JSON.stringify({data: [
        {grade: '2099', major: '数学', department: '示例学院', credit: 50, gpa: 3.88, ranking: 2, code: '20990000001'},
        {major: '统计', ranking: 1},
        {major: '数学', ranking: 2},
        {major: '数学', ranking: 4}
    ]})
    if (pathname.endsWith('/bks_xx_cj.json')) return JSON.stringify({recordsTotal: 2, recordsFiltered: 2, data: [
        ['MATH1001', '2026-2027', '2026-2027学年1学期', '数学分析', 4, 'A', 4],
        ['SUM1001', '2025-2026', '2025-2026学年3学期', '暑期实践', 1, 'P', null]
    ]})
    if (pathname.endsWith('/index.do')) return '<html>研究生成绩</html>'
    if (pathname.endsWith('/jdjscjcx.do')) return JSON.stringify({code: '0', datas: {jdjscjcx: {rows: [
        {KCMC: '高等统计', KCDM: 'STAT900', XF: 2, KCLBMC: '学位课', CJ: 'A-', JDZ: 3.7}
    ]}}})
    if (pathname === '/daystatus.asp') {
        const b = searchParams.get('b')
        return '{"status":[{"room":"' + b + '101","id":"61"},{"room":"' + b + '102","id":"62"}],"time":"\n<script>running</script>"}'
    }
    if (pathname === '/') {
        return '<script>header.innerHTML="";</script>' +
            [61, 62].map(id => '<tr id="r' + id + '"><td id="c' + id + '">' + (id === 61 ? 90 : 120) +
                '</td>' + Array.from({length: 13}, (_, i) => '<td style="background-color: white">' +
                    (id === 61 && i < 3 ? '课程' : '') + '</td>').join('') + '</tr>').join('') + '<script>target.innerHTML</script>'
    }
    if (pathname.endsWith('/fudanelec/wap/default/info')) {
        return JSON.stringify({e: 0, d: {xq: '邯郸', ssmc: '示例楼', fjmc: 101, fj_surplus: 42.5, fj_used: 110.3, fj_update_time: '2026-12-23 00:00:00'}})
    }
    if (pathname.endsWith('/ykt_xszsqyydqk.json')) return JSON.stringify({recordsTotal: 3, data: [
        [1, '邯郸', '示例楼', 101, '2026-12-22', 1.25], [2, '邯郸', '示例楼', 101, '2026-12-21', 0],
        [3, '邯郸', '示例楼', 101, '2026-12-20', 3.1]
    ]})
    if (pathname === '/epay') return '<html>校园卡</html>'
    if (pathname.endsWith('/consume/index')) return '<meta name="_csrf" content="session">'
    if (pathname.endsWith('/consume/query')) {
        const page = params.get('pageNo')
        const date = params.get('endtime').replaceAll('-', '.')
        return '<data><![CDATA[<table><tbody><tr><td><div>' + date + '</div><div>12:08:09</div></td>' +
            '<td><span>消费</span></td><td>&nbsp;' + (page === '1' ? '旦苑食堂' : '北区食堂') +
            '</td><td>-12.50&nbsp;</td></tr></tbody></table><b>' + page + '</b>/2页]]></data>'
    }
    if (pathname.endsWith('/stqk')) return String.raw`<script>
        names = ['北区\n一楼','南区\n南苑餐厅','旦苑\n二楼']; cur=['12',0,'30']; max=[100,90,60];
        names = ['枫林一楼']; cur=[12]; max=[80];
        names = ['江湾一楼']; cur=[21]; max=[60];
        names = ['张江餐厅']; cur=[35]; max=[60];
        </script>`
    if (pathname.endsWith('/fudanbus/wap/default/lists')) {
        const holiday = params.get('holiday')
        return JSON.stringify({e: 0, d: {data: [{lists: [
            {start: '邯郸', end: '江湾', stime: '08.10', etime: '08:40', arrow: '1', holiday},
            {start: '邯郸', end: '江湾', stime: '18:25', etime: '', arrow: '3', holiday},
            {start: '枫林', end: '邯郸', stime: '', etime: '11:00', arrow: '2', holiday}
        ]}]}})
    }
    throw Error('未定义的测试接口 ' + pathname)
}

function providerFixture(input) {
    const {hostname, protocol, pathname, username, password, port, hash} = new URL(input.url)
    if (protocol !== 'https:' || username || password || port || hash) throw Error('请求来源异常')
    if (Object.keys(input).some(key => !['method', 'url', 'body'].includes(key))) throw Error('请求包含额外字段')
    const post = ['/epay/consume/query', '/fudanbus/wap/default/lists', '/data_tables/ykt_xszsqyydqk.json',
        '/data_tables/bks_xx_cj.json'].includes(pathname)
    if (input.method !== (post ? 'POST' : 'GET') || post !== (typeof input.body === 'string'))
        throw Error('请求方法或表单错误')
    if (![
        ['fdjwgl.fudan.edu.cn', '/student/for-std/'],
        ['yzsfwapp.fudan.edu.cn', '/gsapp/sys/wdcjapp/'],
        ['my.fudan.edu.cn', '/simple_list/'],
        ['my.fudan.edu.cn', '/data_tables/'],
        ['ecard.fudan.edu.cn', '/epay'],
        ['classroom.campus.invalid', '/'],
        ['zlapp.fudan.edu.cn', '/fudanelec/'],
        ['zlapp.fudan.edu.cn', '/fudanbus/']
    ].some(([site, prefix]) => hostname === site && pathname.startsWith(prefix))) throw Error('不支持的测试地址')
    if (pathname.endsWith('/my-gpa/search')) {
        const {data} = JSON.parse(fixture(input))
        return JSON.stringify({count: 4, majorCount: 3, data: [
            {...data[0], majorRank: 1, ordinal: 2, majorOrdinal: 1}
        ]})
    }
    if (pathname === '/epay' || pathname.endsWith('/*default/index.do')) return ''
    if (pathname === '/epay/consume/query' && new URLSearchParams(input.body).get('_csrf') !== 'session')
        throw Error('校园卡校验值应由连接服务提供')
    return fixture(input)
}

module.exports = {fixture, providerFixture}
