import {useContext, useEffect, useState} from 'preact/hooks'
import {buildings, departureStop, loadShuttle, loadClassrooms, loadDining} from './data'
import type {Bus} from './data/types'
import {roomView} from './room-filter'
import {Account, Icon, nowInShanghai, Options, Section, Select, Status, useClock, useQuery} from './ui'

const unique = (values: string[]) => [...new Set(values.filter(Boolean))]
const minute = (time: string) => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(time)
    return match ? Number(match[1]) * 60 + Number(match[2]) : NaN
}

function waitText(minutes: number) {
    if (!minutes) return '本分钟发车'
    const hours = Math.floor(minutes / 60)
    return '距发车 ' + (hours ? hours + ' 小时 ' : '') + (minutes % 60 ? minutes % 60 + ' 分钟' : '')
}

function departures(b: Bus) {
    const forward = {from: b.start, to: b.end, time: b.startTime || b.endTime}
    const reverse = {from: b.end, to: b.start, time: b.endTime || b.startTime}
    if (b.direction === '←') return [reverse]
    if (b.direction === '↔') return [forward, reverse]
    if (b.direction === '→') return [forward]
    return []
}

export function Shuttle() {
    const {campus, ctx, user} = useContext(Account)
    const {time, day} = useClock()
    const [mode, setMode] = useState('今天')
    const [failed, setFailed] = useState(false)
    const [start, setStart] = useState<string | null>(null)
    const [end, setEnd] = useState('')
    const q = useQuery(s => loadShuttle(s, {date: day, mode, offline: !user}), [day, mode])
    const routes = (q.data?.rows ?? []).flatMap(departures)
    const stops = unique(routes.flatMap(r => [r.from, r.to]))
    const from = start ?? stops.find(name => name === campus || name === campus + '校区') ?? ''
    const choices = routes.filter(x => (!from || x.from === from) && (!end || x.to === end))
        .sort((a, b) => minute(a.time) - minute(b.time))
    const next = q.data?.predict ? choices.find(x => mode === '明天' || minute(x.time) >= minute(time)) : undefined
    async function open(link: string) {
        setFailed(!(await ctx.host.plugins.openLink('https://www.xyfw.fudan.edu.cn/' + link)).ok)
    }
    return <Section name="校车时刻表" query={q} controls={<>
        <Options label="班表" items={['今天', '明天', '工作日', '节假日']} value={mode} set={setMode}/>
        <div class="group">
            <button class="icontext" onClick={() => open('14/bf/c39309a464063/page.htm')}>官方时刻表 ↗</button>
            <button class="icontext" onClick={() => open('16531/list.htm')}>调整公告 ↗</button>
        </div>
        {failed && <span role="alert" class="warning">无法打开总务处网站，请重试。</span>}
    </>}>{result => {
        const data = result.rows
        const undirected = data.filter(b => !b.direction && (!from || [b.start, b.end].includes(from))
            && (!end || [b.start, b.end].includes(end)))
        const names = unique([...data.flatMap(b => [b.start, b.end]), from, end])
        return <>
            <div class="heading sub">
                <span>{result.source}{['今天', '明天'].includes(mode) &&
                    ' · ' + result.date + (result.holiday ? ' · 节假日班表' : ' · 工作日班表')}</span>
                <span>北京时间 {time}</span>
            </div>
            {result.notice && <p class="warning" role="status">{result.notice}</p>}
            {!data.length ? <Status name="empty">这份班表暂无车次</Status> : <>
            <div class="filters">
                <Select label="出发" value={from} options={names} onChange={v => {
                    setStart(v)
                    if (v && v === end) setEnd('')
                }} any="全部站点"/>
                <button type="button" aria-label="交换出发和到达站点" title="交换出发和到达站点"
                    onClick={() => {setStart(end); setEnd(from)}}><Icon name="swap"/></button>
                <Select label="到达" value={end} options={names.filter(n => n !== from)} onChange={setEnd} any="全部站点"/>
            </div>
            {result.predict && choices.length > 0 && <div class="departure box">
                <div><span class="sub">{next ? mode === '明天' ? '明天首班' : '下一班计划发车' : '今天已无后续班次'}</span>
                    {next && <strong>{next.time}</strong>}</div>
                {next && <><h3>{next.from}<Icon name="forward"/>{next.to}</h3>
                    {mode === '今天' && <span>{waitText(minute(next.time) - minute(time))}</span>}</>}
            </div>}
            {choices.length > 0 && <div class="box departures">
                <div class="row sub"><span>发车时间</span><span>出发</span><span>到达</span><span>上车点</span></div>
                {choices.map((r, i) => <div key={i} class={'row' + (r === next ? ' next' : '')}>
                    <b>{r.time || '—'}</b><span>{r.from}</span><span>{r.to}</span>
                    <span>{departureStop(r.from, r.to) || '—'}</span>
                </div>)}
            </div>}
            {undirected.map((b, i) => <div class="box row" key={i}>
                <span>{b.start} {b.startTime}</span><span>方向未标注</span><span>{b.end} {b.endTime}</span>
            </div>)}
            {!choices.length && !undirected.length && <Status name="empty" action={<button onClick={() => {
                setStart(''); setEnd('')
            }}>查看全部站点</button>}>没有匹配的车次</Status>}
            </>}
        </>
    }}</Section>
}

export function Classrooms() {
    const {campus} = useContext(Account)
    const [building, setBuilding] = useState(() => buildings.find(b => b.campus === campus)?.code || buildings[0].code)
    const [date, setDate] = useState(nowInShanghai().day)
    const [slot, setSlot] = useState(0)
    const [last, setLast] = useState(0)
    const [seats, setSeats] = useState('')
    const q = useQuery(s => loadClassrooms(s, {building, date}), {building, date})
    const selected = buildings.find(b => b.code === building)!
    return <Section name="空教室查询" query={q} controls={<>
        <Select label="校区" value={selected.campus} options={unique(buildings.map(b => b.campus))}
            onChange={v => setBuilding(buildings.find(b => b.campus === v)!.code)}/>
        <Select label="教学楼" value={building} options={buildings.filter(b => b.campus === selected.campus)
            .map(b => [b.code, b.name])} onChange={setBuilding}/>
        <label>日期<input type="date" value={date} onChange={e => {
            const value = e.currentTarget.value
            if (value) setDate(value)
            else e.currentTarget.value = date
        }}/></label>
    </>}>{data => {
        if (!data.length) return <Status name="empty">该教学楼当日没有教室记录</Status>
        const {slots, rooms, first, last: through} = roomView(data, slot, last, seats)
        return <>
            <div class="filters">
                <Select label="空闲时段" value={String(first || '')} options={slots} any="不限节次" onChange={v => {
                    setSlot(Number(v)); setLast(Number(v))
                }}/>
                {first > 0 && <Select label="至" options={slots.slice(first - 1)} value={String(through)} onChange={v => setLast(Number(v))}/>}
                <Select label="座位" value={seats} any="不限人数" options={['30', '50', '80', '100', '150'].map(v => [v, v + ' 座以上'])}
                    onChange={setSeats}/>
            </div>
            <div class="heading"><h3>匹配 {rooms.length} 间</h3>
                <div class="legend"><span>空闲</span><span>占用</span></div>
            </div>
            {!rooms.length ? <Status name="empty">当前时段和座位条件下没有匹配的教室</Status> :
                <div class="box scroll"><table class="rooms" aria-label="空教室节次表">
                    <thead><tr><th>教室</th><th>座位</th>
                        {slots.map(([v]) => <th key={v}>{v}</th>)}</tr></thead>
                    <tbody>{rooms.map(r => <tr key={r.name}><th scope="row">{r.name}</th>
                        <td>{r.seats ?? '—'}</td>
                        {slots.map((_, i) => {
                            const busy = r.busy[i]
                            if (busy === undefined) return <td key={i} aria-label="无数据">—</td>
                            const title = r.name + ' 第 ' + (i + 1) + ' 节' + (busy ? '占用' : '空闲')
                            return <td key={i}><span class={busy ? 'slot busy' : 'slot'} aria-label={title} title={title}>
                                {busy ? '×' : '✓'}</span></td>
                        })}
                    </tr>)}</tbody>
                </table></div>}
        </>
    }}</Section>
}

export function Dining() {
    const [campus, setCampus] = useState('全部')
    const q = useQuery(loadDining)
    const [expired, setExpired] = useState(false)
    useEffect(() => {
        setExpired(false)
        if (!q.data) return
        const timer = window.setTimeout(() => setExpired(true), 300000)
        return () => window.clearTimeout(timer)
    }, [q.data])
    return <Section name="食堂就餐指数" query={q}>{data => {
        if (expired) return <Status name="empty" action={<button onClick={q.refresh}>重新查询</button>}>刷卡数据已超过 5 分钟</Status>
        if (!data.length) return <Status name="empty">暂无食堂刷卡数据</Status>
        const filtered = data.filter(x => campus === '全部' || x.campus === campus)
        const groups = Map.groupBy(filtered, row => row.campus)
        return <>
            <div class="heading">
                <Options label="食堂校区" value={campus} items={['全部', ...unique(data.map(x => x.campus))]} set={setCampus}/>
                <span class="sub">近 5 分钟刷卡次数 / 学期峰值</span>
            </div>
            {!filtered.length && <Status name="empty">该校区暂无数据</Status>}
            <div class="dining-grid">{[...groups].map(([name, rows]) =>
                <section key={name} class="box dining"><h3>{name}</h3>
                    {rows.map((r, i) => <div key={i}>
                        <div class="heading"><span>{r.name || r.hall}</span><span><b>{r.current}</b> / {r.peak}</span></div>
                        <progress aria-label={r.name} value={r.current} max={r.peak || 1}/>
                    </div>)}
                </section>)}
            </div>
        </>
    }}</Section>
}
