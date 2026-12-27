import {DomUtils, parseDocument} from 'htmlparser2'
import {content, elements, invalid, list, obj, read, readObject, text, totalItems} from './shared.ts'
import type {Grade, GradeQuery, Grades, Ranking, CampusProvider} from './types.ts'

const system = 'https://fdjwgl.fudan.edu.cn/student/for-std/'
const graduateSystem = 'https://yzsfwapp.fudan.edu.cn/gsapp/sys/wdcjapp/'
const allScores = 'https://my.fudan.edu.cn/data_tables/bks_xx_cj.json'

function id(value: unknown, subject: string) {
    const raw = text(value)
    if (!/^\d{1,16}$/.test(raw)) invalid(subject)
    return raw
}

function terms(raw: string, name: string) {
    const select = DomUtils.findOne(e => e.attribs.id === name, parseDocument(raw).children)
    if (!select) invalid('学期列表')
    const options = elements(select, 'option').filter(e => /^\d{1,12}$/.test(e.attribs.value))
    if (!options.length) invalid('学期列表')
    const semesters = options.map(e => ({id: e.attribs.value, name: content(e) || e.attribs.value}))
    const current = (options.find(e => Object.hasOwn(e.attribs, 'selected')) ?? options[0]).attribs.value
    return {semesters, current}
}

async function student(provider: CampusProvider) {
    const table = terms(await read(provider, system + 'course-table', '教务系统'), 'allSemesters')
    const route = system + 'course-table/semester/' + table.current + '/print-data'
    const data = await readObject(provider, route, '学籍信息')
    const user = obj(list(data.studentTableVms, '学籍信息')[0], '学籍信息')
    return {studentId: id(user.id, '学籍信息'), ...table}
}

function grade(result: Grade) {
    if (!result.name && !result.code) invalid('成绩')
    return result
}

async function semesterGrades(provider: CampusProvider, studentId: string, semester: string, term: string) {
    const route = system + 'grade/sheet/info/' + studentId + '?semester=' + id(semester, '学期')
    const data = await readObject(provider, route, '学期成绩')
    const map = obj(data.semesterId2studentGrades, '学期成绩')
    return list(map[semester] ?? [], '学期成绩').map(item => {
        const row = obj(item, '学期成绩')
        return grade({
            code: text(row.lessonCode) || text(row.courseCode),
            name: text(row.courseName) || text(row.courseNameEn),
            type: text(row.courseModuleTypeName) || text(row.courseType),
            grade: text(row.gaGrade), gp: text(row.gp), credits: text(row.credit ?? row.credits), term
        })
    })
}

async function graduateGrades(provider: CampusProvider): Promise<Grades> {
    await read(provider, graduateSystem + '*default/index.do', '研究生教务系统')
    const result = await readObject(provider, graduateSystem + 'modules/xscjcx/jdjscjcx.do', '研究生成绩')
    if (text(result.code) !== '0') throw new Error('未取得研究生成绩，请确认研究生教务系统登录状态。')
    const table = obj(obj(result.datas, '研究生成绩').jdjscjcx, '研究生成绩')
    const scores = list(table.rows, '研究生成绩').map(item => {
        const row = obj(item, '研究生成绩')
        return grade({
            code: text(row.KCDM), name: text(row.KCMC), type: text(row.KCLBMC), grade: text(row.CJ),
            gp: text(row.JDZ), credits: text(row.XF), term: text(row.XNXQDM_DISPLAY) || text(row.XNXQ)
        })
    })
    const warnings = Number(table.totalSize) > scores.length ? ['研究生教务系统只返回了部分成绩。'] : []
    return {semesters: [], semester: 'all', scores, rankings: [], warnings}
}

async function allGrades(provider: CampusProvider): Promise<Grade[]> {
    const scores: Grade[] = []
    let previous = ''
    for (let start = 0; start < 2000; start += 100) {
        const data = await readObject(provider, allScores, '历年成绩', {start: String(start), length: '100'})
        const page = list(data.data, '历年成绩')
        const total = totalItems(data)
        if (start > 0 && (previous === JSON.stringify(page) || !page.length && total !== undefined && start < total))
            invalid('历年成绩分页')
        for (const item of page) {
            const row = list(item, '历年成绩')
            if (row.length < 7) invalid('历年成绩')
            const level = text(row[5])
            scores.push(grade({
                code: text(row[0]), term: text(row[2]) || text(row[1]), name: text(row[3]), type: '',
                credits: text(row[4]), grade: level, gp: level === 'P' && Number(row[6]) === 0 ? '' : text(row[6])
            }))
        }
        if (total !== undefined ? scores.length >= total : page.length < 100) return scores
        if (page.length !== 100) invalid('历年成绩分页')
        previous = JSON.stringify(page)
    }
    throw new Error('历年成绩超出分页范围，请按学期查询。')
}

function positive(value: unknown) {
    const n = text(value)
    return /^[1-9]\d{0,7}$/.test(n) ? Number(n) : null
}

function percentile(ordinal: number | null, count: number) {
    return ordinal && ordinal <= count ? (ordinal * 100 / count).toFixed(2) + '%' : ''
}

function personalRanking(result: Record<string, unknown>, username?: string) {
    const rows = list(result.data, '绩点排名').map(value => obj(value, '绩点排名'))
    const legacy = !Object.hasOwn(result, 'count')
    const rankingCount = legacy ? rows.length : positive(result.count) ?? 0
    const key = username?.trim().toLowerCase()
    const matches = rows.filter(row => key && text(row.code).toLowerCase() === key)
    if (matches.length !== 1) return {rankings: [], rankingCount, majorCount: 0}
    const self = matches[0]
    const rank = positive(self.ranking)
    const major = text(self.major)
    const inMajor = legacy && major ? rows.filter(row => text(row.major) === major) : []
    const majorCount = legacy ? inMajor.length : positive(result.majorCount) ?? 0
    const position = (group: typeof rows) => rank && group.length
        ? 1 + group.filter(row => (positive(row.ranking) ?? Infinity) < rank).length : null
    const ordinal = legacy ? position(rows) : positive(self.ordinal)
    const majorOrdinal = legacy ? position(inMajor) : positive(self.majorOrdinal)
    const majorRank = legacy ? majorOrdinal : positive(self.majorRank)
    const own: Ranking = {
        self: true, department: text(self.department), major, year: text(self.grade),
        credits: text(self.credit), gpa: text(self.gpa), rank,
        percentile: rank ? percentile(ordinal, rankingCount) : '',
        majorRank, majorPercentile: majorRank ? percentile(majorOrdinal, majorCount) : ''
    }
    return {rankings: [own], rankingCount, majorCount}
}

async function gpa(provider: CampusProvider, studentId: string, username?: string) {
    const raw = await read(provider, system + 'grade/my-gpa/search-index/' + studentId, '绩点信息')
    const inputs = elements(parseDocument(raw), 'input')
    const field = (name: string) => id(inputs.find(e => e.attribs.name === name)?.attribs.value, '绩点信息')
    const params = new URLSearchParams({
        studentAssoc: studentId, grade: field('grade'), departmentAssoc: field('departmentAssoc'), majorAssoc: ''
    })
    const result = await readObject(provider, system + 'grade/my-gpa/search?' + params, '绩点排名')
    return personalRanking(result, username)
}

export async function loadGrades(provider: CampusProvider, query: GradeQuery): Promise<Grades> {
    if (query.graduate) return graduateGrades(provider)
    if (query.semester && query.semester !== 'all') id(query.semester, '学期')
    const warnings: string[] = []
    const result: Grades = {semesters: [], semester: 'all', scores: [], rankings: [], warnings}
    let account: Awaited<ReturnType<typeof student>>
    try {
        account = await student(provider)
    } catch (error) {
        if (query.semester && query.semester !== 'all') throw error
        try {
            result.scores = await allGrades(provider)
        } catch {
            throw error
        }
        warnings.push('教务系统暂不可用，当前显示校方门户的历年成绩，无法查询院系排名。')
        return result
    }
    const {studentId, current} = account
    try {
        const route = system + 'grade/sheet/semester-index/' + studentId
        const sheet = terms(await read(provider, route, '成绩学期'), 'semester').semesters
        const merged = new Map([...account.semesters, ...sheet].map(item => [item.id, item]))
        result.semesters = [...merged.values()].sort((a, b) => Number(b.id) - Number(a.id))
    } catch {
        result.semesters = account.semesters
        warnings.push('成绩学期列表暂不可用，沿用课表学期，可能缺少短学期。')
    }
    const requested = query.semester || current
    const term = result.semesters.find(item => item.id === requested)
    if (query.semester && query.semester !== 'all' && !term) throw new Error('所选学期不在当前账号的成绩列表中。')
    const selected = term ?? result.semesters[0]
    result.semester = requested === 'all' ? 'all' : selected.id
    try {
        result.scores = requested === 'all' ? await allGrades(provider)
            : await semesterGrades(provider, studentId, selected.id, selected.name)
    } catch (error) {
        try {
            Object.assign(result, await gpa(provider, studentId, query.username))
        } catch {
            throw error
        }
        if (!result.rankings.length) throw error
        result.scoreUnavailable = true
        warnings.push('成绩查询失败，当前仅显示绩点排名。')
        return result
    }
    try {
        Object.assign(result, await gpa(provider, studentId, query.username))
        if (!result.rankings.length) warnings.push(result.rankingCount
            ? '排名中未能识别本人，仅显示院系统计人数和本人成绩。'
            : '校方暂未返回排名数据。')
    } catch {
        warnings.push('暂时无法取得绩点排名，已保留成绩。')
    }
    return result
}
