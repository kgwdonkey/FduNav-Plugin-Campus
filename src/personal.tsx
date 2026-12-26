import {useContext, useState} from 'preact/hooks'
import {loadCard, loadDorm, loadGrades} from './data'
import {Account, Metrics, Options, Pager, Section, Select, Status, Table, Warnings, nowInShanghai, useQuery} from './ui'

export function Gradebook() {
    const {user, graduate: initial} = useContext(Account)
    const [graduate, setGraduate] = useState(initial)
    const [semester, setSemester] = useState<string>()
    const q = useQuery(s => loadGrades(s, {graduate, semester, username: user}), {graduate, semester})
    const levels = ['本科生', '研究生']
    return <Section name="成绩与排名" query={q} controls={<>
        <Options label="学历阶段" items={levels} value={levels[Number(graduate)]} set={v => {
            if (graduate !== (v === levels[1])) {
                setGraduate(v === levels[1])
                setSemester(undefined)
            }
        }}/>
        {!graduate && q.data?.semesters.length ? <Select label="学期"
            value={q.data.semester || semester || 'all'}
            options={[[ 'all', '全部学期' ], ...q.data.semesters.map((t): [string, string] => [t.id, t.name])]}
            onChange={setSemester}/> : null}
        {q.error && semester && <button onClick={() => setSemester(undefined)}>返回默认学期</button>}
    </>}>{data => {
        const self = data.rankings.find(r => r.self)
        return <>
            <Warnings messages={data.warnings}/>
            {self && <>
                <h3>{[self.year && self.year + ' 级', self.department, self.major].filter(Boolean).join(' · ')}</h3>
                <Metrics items={[['累计绩点', self.gpa], ['已修学分', self.credits],
                    ['院系排名', self.rank, self.percentile ? '前 ' + self.percentile : ''],
                    ['专业排名', self.majorRank, self.majorPercentile ? '前 ' + self.majorPercentile : '']]}/>
            </>}
            {!!data.rankingCount && <p class="sub">
                参与统计 · 院系 {data.rankingCount} 人
                {!!data.majorCount && <> · 同专业 {data.majorCount} 人</>}
                {self && <> · 并列名次按首位计算百分比</>}
            </p>}
            {!data.scoreUnavailable && <>
            <h3>课程成绩 · {data.scores.length} 门</h3>
            {data.scores.length ? <Table label="课程成绩" headers={['课程', '类别', '学分', '成绩', '绩点', '学期']}
                rows={data.scores.map(r => [
                    <><b>{r.name}</b>{r.code && <small>{r.code}</small>}</>, r.type, r.credits,
                    r.grade ? <b>{r.grade}</b> : null, r.gp, r.term])}/> :
                <Status name="empty">本次查询未返回课程成绩，请以学校教务系统为准。</Status>}
            </>}
        </>
    }}</Section>
}

export function Dorm() {
    const [page, setPage] = useState(1)
    const q = useQuery(s => loadDorm(s, page), page)
    return <Section name="寝室用电" query={q} controls={page > 1 && q.error &&
        <button onClick={() => setPage(1)}>回到最近记录</button>}>{data => {
        const highest = Math.max(...data.history.map(h => Number(h.amount) || 0), 1)
        return <>
            <Warnings messages={data.warnings}/>
            <div class="heading">
                <h3>{data.name || '当前寝室'}</h3>
                {data.updated && <span class="sub">抄表时间 {data.updated}</span>}
            </div>
            <Metrics items={[['剩余电量', data.available, 'kWh'], ['已用电量', data.used, 'kWh']]}/>
            {!data.historyUnavailable && <>
            <h3>历史用电</h3>
            {data.history.length ?
                <Table label="历史用电" headers={['日期', '寝室', '用电量（kWh）']}
                    rows={data.history.map(d => [d.date, d.name,
                        <div class="usage"><progress value={Number(d.amount) || 0} max={highest} aria-label={d.date + ' 用电量'}/>
                            <b>{d.amount || '—'}</b></div>])}/> :
                <Status name="empty">暂无历史用电记录</Status>}
            <Pager page={page} set={setPage} more={data.hasMore}/>
            </>}
        </>
    }}</Section>
}

function lastDays(day: string, days: number) {
    return new Date(Date.parse(day) - (days - 1) * 86400000).toISOString().slice(0, 10)
}

export function Card() {
    const today = nowInShanghai().day
    const [range, setRange] = useState({start: lastDays(today, 7), end: today, page: 1})
    const [start, setStart] = useState(range.start)
    const [end, setEnd] = useState(range.end)
    const q = useQuery(s => loadCard(s, range), range)
    const presets = ['近 7 天', '近 15 天', '近 30 天']
    const active = presets.find(p => range.end === today && lastDays(today, Number(p.split(' ')[1])) === range.start)
    const problem = !start || !end ? '请选择起止日期' : start > end ? '开始日期晚于结束日期' :
        end > today ? '结束日期晚于今天' : start < lastDays(end, 32) ? '起止日期间隔不能超过 31 天' : ''
    return <Section name="校园卡流水" query={q} controls={<>
        <Options label="常用日期" items={presets} value={active || ''} set={v => {
            const since = lastDays(today, Number(v.split(' ')[1]))
            setStart(since); setEnd(today)
            setRange({start: since, end: today, page: 1})
        }}/>
        <label>从<input value={start} type="date" max={today} onChange={e => setStart(e.currentTarget.value)}/></label>
        <label>到<input value={end} type="date" max={today} onChange={e => setEnd(e.currentTarget.value)}/></label>
        <button class="primary" disabled={Boolean(problem) || q.pending} onClick={() => {
            if (range.start === start && range.end === end && range.page === 1) q.refresh()
            else setRange({start, end, page: 1})
        }}>查询</button>
        {problem && <span class="warning" role="alert">{problem}</span>}
        {q.error && range.page > 1 && <button onClick={() => setRange({...range, page: 1})}>返回首页</button>}
    </>}>{data => <>
        <h3>{range.start} 至 {range.end}</h3>
        {data.records.length ? <Table label="校园卡流水" headers={['时间', '交易地点', '类型', '金额（元）']}
            rows={data.records.map(r => [r.time, r.location, r.type, <b class={r.payment.startsWith('+') ? 'income' : ''}>
                {r.payment || '—'}</b>])}/> : <Status name="empty">所选日期内没有交易记录</Status>}
        <Pager page={range.page} pages={data.pages} set={page => setRange({...range, page})}/>
    </>}</Section>
}
