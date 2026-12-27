import timetable from './shuttle-autumn.json' with {type: 'json'}
import {isoDate} from './shared.ts'
import {loadBus} from './travel.ts'
import type {Bus, CampusProvider, Shuttle} from './types.ts'

const names: Record<string, string> = {handan: '邯郸', fenglin: '枫林', jiangwan: '江湾', zhangjiang: '张江'}
const stops = [
    {from: '邯郸', to: ['江湾', '张江'], name: '日月西路理科图书馆旁'},
    {from: '邯郸', to: ['枫林'], name: '老化学楼东侧'},
    {from: '江湾', to: ['邯郸', '枫林', '张江'], name: '教学楼附近宣传栏旁'},
    {from: '枫林', to: ['邯郸'], name: '西苑 8 号楼东南侧，同生西路旁'},
    {from: '枫林', to: ['江湾', '张江'], name: '西苑 8 号楼西南侧，同生西路旁'},
    {from: '张江', to: ['邯郸', '江湾'], name: '一期微电子楼南侧'},
    {from: '张江', to: ['枫林'], name: '二期化学南楼南侧'}
]
const exceptions = [
    ['2026-09-25', '2026-09-27'], ['2026-10-01', '2026-10-07'],
    ['2026-10-10', '2026-10-10'], ['2027-01-01', '2027-01-03']
]

export function departureStop(from: string, to: string) {
    return stops.find(stop => stop.from === from.replace(/校区$/, '') && stop.to.includes(to.replace(/校区$/, '')))?.name ?? ''
}

function localTrips(holiday: boolean, date: string): Bus[] {
    const rows: Bus[] = []
    const schedule = {...(holiday ? timetable.weekend : timetable.weekday)}
    if (date >= '2026-12-19') {
        schedule['fenglin-zhangjiang'] = holiday ? '08:30 16:00' : '07:00 07:30 09:00 12:15 14:00 16:30 19:00 20:30 21:20'
        schedule['zhangjiang-fenglin'] = holiday ? '11:00 17:00' : '07:00 07:50 09:00 12:15 15:00 16:45 19:00 21:20'
    }
    for (const [route, times] of Object.entries(schedule)) {
        const [a, b] = route.split('-')
        for (const startTime of times.split(' ')) {
            rows.push({start: names[a], end: names[b], startTime, endTime: '', direction: '→', holiday})
        }
    }
    return rows.sort((a, b) => a.startTime.localeCompare(b.startTime))
}

function removeSuspendedTrips(rows: Bus[]) {
    return rows.flatMap<Bus>(row => {
        if (![row.start, row.end].some(stop => stop.includes('邯郸'))) return [row]
        if (row.direction !== '↔') return (row.startTime || row.endTime) < '12:00' ? [] : [row]
        const startTime = row.startTime < '12:00' ? '' : row.startTime
        const endTime = row.endTime < '12:00' ? '' : row.endTime
        if (!startTime && !endTime) return []
        return [{...row, startTime, endTime, direction: startTime && endTime ? '↔' : startTime ? '→' : '←'}]
    })
}

export async function loadShuttle(provider: CampusProvider, options: {date: string; mode: string; offline?: boolean}): Promise<Shuttle> {
    isoDate(options.date)
    const {mode, offline} = options
    if (!['今天', '明天', '工作日', '节假日'].includes(mode)) throw new Error('请选择校车班表。')
    const day = new Date(options.date)
    if (mode === '明天') day.setUTCDate(day.getUTCDate() + 1)
    const date = day.toISOString().slice(0, 10)
    const manual = mode === '工作日' || mode === '节假日'
    const holiday = manual ? mode === '节假日' : date !== '2026-09-20' && [6, 0].includes(day.getUTCDay())
    const special = !manual && exceptions.some(([start, end]) => start <= date && date <= end)
    const warnings: string[] = []
    let rows: Bus[] | undefined
    if (offline) {
        warnings.push('未登录，显示随包附带的常规班表。')
    } else {
        try {
            rows = await loadBus(provider, {holiday})
        } catch (error) {
            const reason = error instanceof Error ? error.message : ''
            if (reason === '查询已取消。') throw error
            warnings.push(reason.startsWith('校园网 VPN 插件服务不可用') ? reason : /登录|认证|权限|授权|验证/.test(reason)
                ? '未能获取在线校车班表。请检查复旦账号登录状态和校园网连接后刷新，当前使用本地班表。' : '未能获取在线校车班表，已切换到本地班表。')
        }
    }
    const local = rows === undefined
    const expired = local && (date < '2026-09-19' || date > '2027-01-09')
    if (local) {
        warnings.push('本地班表适用期为 2026-09-19 至 2027-01-09，节假日班次为常规双休日班表。')
        if (expired) warnings.push('已超出适用期，仅供参考。')
    }
    if (special) warnings.push('假期或调休日，请以总务处专项通知为准。')
    rows ??= localTrips(holiday, date)
    if (!local && date >= '2026-12-19' && date <= '2027-01-09' &&
        rows.some(row => /枫林.*张江|张江.*枫林/.test(row.start + row.end))) {
        warnings.push('枫林与张江往返班次已于 12 月 19 日调整，请以总务处通知为准。')
    }
    if (!manual && date === '2026-11-21') {
        rows = removeSuspendedTrips(rows)
        warnings.push('乐跑赛期间，往返邯郸的班次在 12 点前暂停。')
    }
    if ((special || expired) && !manual) {
        rows = []
        warnings.push('可切换到常规工作日或节假日班表查阅。')
    }
    return {
        rows, source: local ? '本地班表 · 2026 秋季' : '校方在线班表', date, holiday,
        notice: warnings.join(''), predict: !manual && !special && !expired
    }
}
