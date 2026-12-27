import {connect, type PageContext} from '@host/plugin-sdk'
import {render} from 'preact'
import {useLayoutEffect, useState} from 'preact/hooks'
import {Account, Icon, Status, providerId} from './ui'
import {Classrooms, Dining, Shuttle} from './travel'
import {Card, Dorm, Gradebook} from './personal'
import './style.css'

const sections = {
    bus: ['校车', Shuttle],
    rooms: ['空教室', Classrooms],
    dining: ['食堂', Dining],
    dorm: ['寝室用电', Dorm],
    card: ['校园卡', Card],
    grades: ['成绩排名', Gradebook]
} as const

type Tab = keyof typeof sections
type Identity = {
    user: string
    graduate: boolean
    campus: string
    revision: number
}

function App({ctx}: {ctx: PageContext}) {
    const [tab, activate] = useState<Tab>('bus')
    const [identity, update] = useState<Identity>()
    const [problem, report] = useState('')
    const [hidden, hide] = useState(false)
    const [routeChanged, setRouteChanged] = useState(false)
    const [vpnUnavailable, setVpnUnavailable] = useState(false)
    const [revision, restart] = useState(0)
    const supported = ctx.plugin.manifest.apiVersion === 2 && !!ctx.plugin.manifest.dependencies?.[providerId]
    useLayoutEffect(() => {
        window.scrollTo(0, 0)
    }, [tab, revision])
    function reset() {
        update(undefined)
        report('')
        setRouteChanged(false)
        setVpnUnavailable(false)
        activate('bus')
        restart(n => n + 1)
    }
    useLayoutEffect(() => {
        if (!supported) return
        let alive = true
        const off = ctx.events.on('host:account.changed', reset)
        const disconnect = ctx.events.subscribe(providerId, 'route.changed', () => setRouteChanged(true))
        const visibility = () => {
            if (document.hidden) hide(true)
            else reset()
        }
        document.addEventListener('visibilitychange', visibility)
        const identify = async () => {
            const status = await ctx.sessions.status('fudan-uis')
            if (!alive) return
            if (!status.ok) {
                report('无法确认登录状态')
                return
            }
            const user = status.data.signedIn ? status.data.account : null
            if (!user) {
                update({user: '', revision, campus: '邯郸', graduate: false})
                return
            }
            const prefs = await ctx.host.messagePreferences.get()
            if (!alive) return
            const profile = prefs.ok ? prefs.data : null
            update({user, revision, campus: profile?.campus?.replace(/校区$/, '') || '邯郸',
                graduate: ['doctoral', 'master'].includes(profile?.educationLevel ?? '')})
        }
        void identify().catch(() => {if (alive) report('无法确认登录状态')})
        return () => {
            alive = false
            off()
            disconnect()
            document.removeEventListener('visibilitychange', visibility)
        }
    }, [revision, supported])
    const Page = sections[tab][1]
    const openAccount = async () => {
        const result = await ctx.router.open('settings.account')
        if (!result.ok) {
            update(undefined)
            report('请从 FduNav 设置打开账号页面')
        }
    }
    const openVpn = async () => {
        const result = await ctx.router.open(`plugin.${providerId}/network`)
        setVpnUnavailable(!result.ok)
    }
    return <>
        <header>
            <div class="heading">
                <h1>校园服务</h1>
                <div class="group">
                    <button class="icontext" onClick={openVpn} aria-label="校园网 VPN">
                        <Icon name="network"/>校园网 VPN</button>
                    {identity?.user && <button class="icontext" onClick={() => hide(!hidden)}
                        aria-label={hidden ? '显示数据' : '隐藏数据'}><Icon name={hidden ? 'hidden' : 'eye'}/>
                        <span>{hidden ? '显示数据' : '隐藏数据'}</span></button>}
                    <button class="icontext" onClick={openAccount} aria-label="账号设置">
                        <Icon name="account"/>{identity?.user ? '已登录' : '登录'}</button>
                </div>
            </div>
            {vpnUnavailable && <div class="group warning" role="alert">
                校园网 VPN 页面不可用，请检查插件版本和启用状态。
                <button class="icontext" onClick={() => void ctx.router.open('settings.plugins')}>插件管理</button>
            </div>}
            <nav aria-label="服务分类">
                {(Object.keys(sections) as Tab[]).map(key =>
                    <button key={key} aria-pressed={tab === key} onClick={() => activate(key)}>
                        <Icon name={key}/>{sections[key][0]}
                    </button>)}
            </nav>
        </header>
        {!supported ? <Status name="error">未检测到配套依赖。请先启用校园网 VPN 1.1.0 或更高的 1.x 版本，再启用校园服务。</Status> :
            problem || (identity && !identity.user && tab !== 'bus') ? <Status name="account" action={<div class="group">
                <button onClick={reset}>重试</button><button class="primary" onClick={openAccount}>账号设置</button>
            </div>}>{problem || '请登录复旦统一身份账号'}</Status> :
            hidden || routeChanged ? <Status name="hidden" action={<button onClick={() => {
                hide(false)
                setRouteChanged(false)
            }}>重新查询</button>}>{routeChanged ? '校园网连接已变化，已清除本页结果' : '数据已隐藏'}</Status> :
            identity ? <Account.Provider value={{ctx, ...identity, invalidate: reset}}>
                <Page key={identity.revision + tab}/>
            </Account.Provider> :
            <Status name="refresh">正在确认账号…</Status>}
    </>
}

const root = document.getElementById('root')!
const timeout = setTimeout(() => {
    root.textContent = '无法连接 FduNav。请确认桌面版支持插件 API 2 且已启用校园网 VPN，再重新打开校园服务。'
}, 6000)
void connect().then(ctx => {
    clearTimeout(timeout)
    render(<App ctx={ctx}/>, root)
})
