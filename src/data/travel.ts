import {invalid, isoDate, list, obj, parse, read, readObject, text} from './shared.ts'
import type {Bus, ClassroomQuery, Room, CampusProvider} from './types.ts'

const campusNames = ['邯郸', '枫林', '江湾', '张江']
const campusBuildings = [
    {HGD: '光华楼东辅楼', HGX: '光华楼西辅楼', H2: '第二教学楼', H3: '第三教学楼', H4: '第四教学楼', H5: '第五教学楼', H6: '第六教学楼'},
    {F1: '第一教学楼', F2: '第二教学楼'},
    {JA: '教学楼 A', JB: '教学楼 B'},
    {Z2: '第二教学楼'}
]

export const buildings = campusBuildings.flatMap((group, i) =>
    Object.entries(group).map(([code, name]) => ({campus: campusNames[i], code, name: name + ' · ' + code})))

function busTime(value: unknown) {
    const raw = text(value)
    if (!raw) return ''
    const match = /^([01]?\d|2[0-3])[:.：]([0-5]\d)$/.exec(raw)
    if (!match) invalid('校车时刻')
    return match[1].padStart(2, '0') + ':' + match[2]
}

export async function loadBus(provider: CampusProvider, {holiday}: {holiday: boolean}): Promise<Bus[]> {
    const subject = '校车班表'
    const data = await readObject(provider, 'https://zlapp.fudan.edu.cn/fudanbus/wap/default/lists',
        subject, {holiday: holiday ? '1' : '0'})
    const routes = list(obj(data.d, subject).data, subject)
    const result: Bus[] = []
    const arrows = ['', '↔', '←', '→'] as const
    for (const group of routes) {
        const entries = obj(group, subject).lists
        if (entries == null) continue
        for (const item of list(entries, subject)) {
            const row = obj(item, subject)
            const startTime = busTime(row.stime)
            const endTime = busTime(row.etime)
            if (!startTime && !endTime) continue
            const start = text(row.start)
            const end = text(row.end)
            if (!start || !end || !/^[0-3]$/.test(text(row.arrow))) invalid(subject)
            const direction = arrows[Number(row.arrow)]
            result.push({start, end, startTime, endTime, direction, holiday: row.holiday == null ? holiday : Number(row.holiday) !== 0})
        }
    }
    return result.sort((a, b) => (a.startTime || a.endTime).localeCompare(b.startTime || b.endTime))
}

function roomList(status: string) {
    const raw = /"status"\s*:\s*(\[(?:"(?:\\.|[^"\\])*"|[^"\]])*\])/.exec(status)?.[1]
    if (!raw) invalid('教室列表')
    const names = new Map<string, string>()
    for (const record of list(parse(raw, '教室列表'), '教室列表')) {
        const row = obj(record, '教室列表')
        const id = text(row.id)
        const room = text(row.room)
        if (!/^\d{1,12}$/.test(id) || !room || names.has(id)) invalid('教室编号')
        names.set(id, room)
    }
    return names
}

export async function loadClassrooms(provider: CampusProvider, query: ClassroomQuery): Promise<Room[]> {
    isoDate(query.date)
    if (!buildings.some(b => b.code === query.building)) throw new Error('请选择有效的教学楼。')
    const root = 'https://classroom.campus.invalid/'
    const status = root + 'daystatus.asp?b=' + query.building + '&day=' + query.date
    const rooms = roomList(await read(provider, status, '教室列表'))
    if (!rooms.size) return []
    const detail = root + '?b=' + query.building + '&c=&p=&day=' + query.date
    const raw = (await read(provider, detail, '教室占用情况')).replace(/\\(["'])/g, '$1')
    const markers = [...raw.matchAll(/["']([cr])(\d{1,12})["']/g)]
    const result = new Map<string, Room>()
    for (const [index, marker] of markers.entries()) {
        const name = rooms.get(marker[2])
        if (!name || marker[1] !== 'c' || result.has(marker[2])) continue
        const part = raw.slice(marker.index, markers[index + 1]?.index).split('innerHTML', 1)[0]
        const cells = [...part.matchAll(/<td\b[^>]*\bstyle\s*=\s*["'][^"']*background-color\b[^>]*>([\s\S]*?)<\/td\s*>/gi)]
        let seats = />\s*(\d{1,5})\s*</.exec(part.slice(0, cells[0]?.index))?.[1]
        if (cells.length === 15) {
            const capacity = cells[0][1].replace(/<[^>]*>|&nbsp;|&#160;/gi, '').trim()
            if (!/^\d{1,5}$/.test(capacity)) invalid('教室容量')
            seats = capacity
            cells.shift()
        }
        if (cells.length !== 13 && cells.length !== 14) invalid('教室节次')
        const busy = cells.map(cell => !!cell[1].replace(/&nbsp;|&#160;|<br\s*\/?>/gi, '').trim())
        result.set(marker[2], {name, seats: seats ? Number(seats) : null, busy})
    }
    if (result.size !== rooms.size) throw new Error('教室列表和占用情况不一致，请刷新重试。')
    return [...result.values()]
}

export {campusNames}
