import type {PageContext, Result} from '@host/plugin-sdk'
import {type ComponentChildren, createContext} from 'preact'
import {useContext, useEffect, useLayoutEffect, useState} from 'preact/hooks'
import type {CampusProvider} from './data/types'

export const providerId = 'io.github.kgwdonkey.campus-vpn'
type NetworkService = CampusProvider & {waitingForLogin(): Promise<Result<boolean>>}

const paths = {
    network: 'M3 4h18v13H3zM12 17v4M8 21h8',
    bus: 'M4 17V6c0-2 2-3 8-3s8 1 8 3v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2ZM4 7h16M4 13h16M8 16h.1M16 16h.1M6 19v2M18 19v2',
    rooms: 'M3 21h18M5 21V4l11-2v19M16 7h3v14M9 8h3M9 12h3M10 21v-5',
    dining: 'M4 3v6a3 3 0 0 0 6 0V3M7 3v18M19 21V3c-4 0-5 6-5 11h5',
    dorm: 'M13 2 4 14h7l-1 8 10-13h-8z',
    card: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM2 10h20M6 15h4',
    grades: 'M2 9 12 4l10 5-10 5Zm4 3v5q6 5 12 0v-5M22 9v7',
    refresh: 'M21 4v6h-6M3 20v-6h6M4 10a8.2 8.2 0 0 1 14-4l3 4M20 14a8.2 8.2 0 0 1-14 4l-3-4',
    eye: 'M2 12q10-16 20 0-10 16-20 0Zm7 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
    hidden: 'M3 3l18 18M9 5q7-3 13 7l-3 4M15 19Q8 22 2 12l3-4',
    account: 'M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
    swap: 'M3 8h17l-4-4M21 16H4l4 4',
    error: 'M12 8v5m0 3h.01M2.5 12a9.5 9.5 0 1 0 19 0 9.5 9.5 0 1 0-19 0',
    empty: 'M4 5h16l2 9v5H2v-5L4 5ZM2 14h6l2 2h4l2-2h6',
    forward: 'M4 12h16m-6-6 6 6-6 6',
}

export function Icon({name}: {name: keyof typeof paths}) {
    return <svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75" fill="none"
                stroke-linecap="round" stroke-linejoin="round"><path d={paths[name]}/></svg>
}

export const Account = createContext<{
    ctx: PageContext
    user: string
    graduate: boolean
    campus: string
    invalidate: () => void
}>(null!)

export function nowInShanghai(date = new Date()) {
    const local = new Date(date.getTime() + 28800000)
    return {day: local.toISOString().slice(0, 10), time: local.toISOString().slice(11, 16), weekday: local.getUTCDay()}
}

export function useClock() {
    const [clock, tick] = useState(() => nowInShanghai())
    useEffect(() => {
        const timer = window.setInterval(() => tick(nowInShanghai()), 15000)
        return () => window.clearInterval(timer)
    }, [])
    return clock
}

function safeError(error: unknown, username: string) {
    const message = (error instanceof Error ? error.message : '').trim()
    if (message.length > 100 || !/[\p{Script=Han}]/u.test(message) ||
        message.includes(username) || /[<>@{}]|https?:|\d{7,}|cookie|token|password|session/i.test(message)) {
        return '未能读取校园服务数据，请检查校园网连接或在账号设置中重新登录。'
    }
    return message
}

type Loaded<T> = {key: string; data?: T; error?: string; time?: string}

export function useQuery<T>(request: (s: CampusProvider) => Promise<T>, params: unknown = null) {
    const {ctx, user, invalidate} = useContext(Account)
    const [revision, change] = useState(0)
    const key = JSON.stringify([params, revision])
    const [loaded, show] = useState<Loaded<T>>({key: ''})
    useLayoutEffect(() => {
        let active = true
        const controller = new AbortController()
        const provider = ctx.services.use<NetworkService>(providerId, controller.signal)
        const reader: CampusProvider = {
            async readCampus(input) {
                if (!active || !user) throw new Error('查询已取消。')
                let result = await provider.readCampus(input)
                for (let n = 0; n < 4 && active && !result.ok && result.error === '插件请求超时。'; n++) {
                    const state = await provider.waitingForLogin()
                    if (!active || !state.ok || !state.data) break
                    result = await provider.readCampus(input)
                }
                if (!active) throw new Error('查询已取消。')
                return result
            }
        }
        async function load() {
            try {
                const data = await request(reader)
                if (!active) return
                const status = user && await ctx.sessions.status('fudan-uis')
                if (!active) return
                if (status && (!status.ok || !status.data.signedIn || status.data.account !== user)) {
                    invalidate()
                    return
                }
                show({key, data, time: nowInShanghai().time})
            } catch (e) {
                if (active) show({key, error: safeError(e, user)})
            }
        }
        void load()
        return () => {
            active = false
            controller.abort()
        }
    }, [key, user, ctx])
    const ready = loaded.key === key
    return {
        ...(ready ? loaded : {key}),
        pending: !ready,
        refresh: () => change(n => n + 1)
    }
}

export function Status({name, children, action}: {
    name: 'empty' | 'refresh' | 'error' | 'account' | 'hidden'
    children: ComponentChildren
    action?: ComponentChildren
}) {
    return <div role={name === 'error' ? 'alert' : 'status'} class={'status ' + name}>
        <Icon name={name}/><span>{children}</span>{action}
    </div>
}

export function Section<T>({name, query, controls, children}: {
    name: string
    query: ReturnType<typeof useQuery<T>>
    controls?: ComponentChildren
    children: (data: T) => ComponentChildren
}) {
    return <section class="pane" aria-label={name} aria-busy={query.pending}>
        <div class="heading"><h2>{name}</h2>
            <div class="group">
                {query.time && <time>{query.time} 更新</time>}
                <button class="icontext" type="button" onClick={query.refresh} disabled={query.pending}>
                    <Icon name="refresh"/>刷新
                </button>
            </div>
        </div>
        {controls && <div class="filters">{controls}</div>}
        {query.pending ? <Status name="refresh">正在查询{name}…</Status> :
            query.error ? <Status name="error"
                action={<button onClick={query.refresh} class="primary">重试</button>}>{query.error}</Status> :
                query.data !== undefined && children(query.data)}
    </section>
}

export function Select({label, value, options, onChange, any, disabled}: {
    label: string
    value: string
    options: (string | [string, string])[]
    onChange: (value: string) => void
    any?: string
    disabled?: boolean
}) {
    return <label>{label}
        <select value={value} disabled={disabled} onChange={e => onChange(e.currentTarget.value)}>
            {any && <option value="">{any}</option>}
            {options.map(item => {
                const [id, text] = typeof item === 'string' ? [item, item] : item
                return <option key={id} value={id}>{text}</option>
            })}
        </select>
    </label>
}

export function Options({label, items, value, set}: {
    label: string
    items: string[]
    value: string
    set: (value: string) => void
}) {
    return <div class="options" role="group" aria-label={label}>
        {items.map(item => <button key={item} type="button" aria-pressed={value === item} onClick={() => set(item)}>{item}</button>)}
    </div>
}

export function Metrics({items}: {items: [string, string | number | null, string?][]}) {
    return <dl class="metrics box">{items.map(([label, value, unit]) =>
        <div key={label}><dt>{label}</dt><dd>{value === null || value === '' ? '—' :
            <>{value}{unit && <small>{unit}</small>}</>}</dd></div>)}</dl>
}

export function Table({headers, rows, label}: {
    headers: string[]
    rows: ComponentChildren[][]
    label: string
}) {
    return <div class="box scroll"><table aria-label={label}>
        <thead><tr>{headers.map(title => <th scope="col" key={title}>{title}</th>)}</tr></thead>
        <tbody>{rows.map((cells, i) => <tr key={i}>{cells.map((v, j) =>
            <td key={j}>{v === '' || v == null ? '—' : v}</td>)}</tr>)}</tbody>
    </table></div>
}

export function Pager({page, set, pages, more}: {page: number; set: (page: number) => void; pages?: number; more?: boolean}) {
    if (page === 1 && !more && (pages ?? 1) <= 1) return null
    return <div class="pager">
        <button disabled={page <= 1} onClick={() => set(page - 1)}>上一页</button>
        <span>{page}{pages ? ' / ' + pages : ''} 页</span>
        <button disabled={pages ? page >= pages : !more} onClick={() => set(page + 1)}>下一页</button>
    </div>
}

export function Warnings({messages}: {messages: string[]}) {
    return <>{messages.map(message => <p class="warning" role="status" key={message}>{message}</p>)}</>
}
