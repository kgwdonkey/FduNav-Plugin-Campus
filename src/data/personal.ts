import {parseDocument} from 'htmlparser2'
import {children, content, elements, invalid, isoDate, list, numberText, obj, read, readObject, text, totalItems} from './shared.ts'
import type {Card, CardQuery, Dorm, CampusProvider} from './types.ts'

export async function loadDorm(provider: CampusProvider, page = 1): Promise<Dorm> {
    if (!Number.isInteger(page) || page < 1 || page > 3334) throw new Error('用电记录页码无效。')
    const state: Dorm = {name: '', available: '', used: '', updated: '', history: [], hasMore: false, warnings: []}
    const subject = '寝室电量'
    let failure: unknown
    try {
        const data = await readObject(provider, 'https://zlapp.fudan.edu.cn/fudanelec/wap/default/info', subject)
        const row = obj(data.d, subject)
        const available = numberText(row.fj_surplus, subject)
        const used = numberText(row.fj_used, subject)
        state.name = [row.xq, row.ssmc, row.fjmc].map(text).filter(Boolean).join(' · ')
        state.available = available
        state.used = used
        state.updated = text(row.fj_update_time)
    } catch (error) {
        failure = error
        state.warnings.push('暂时无法查询当前寝室电量。')
    }
    try {
        const subject = '寝室用电记录'
        const offset = (page - 1) * 30
        const data = await readObject(provider, 'https://my.fudan.edu.cn/data_tables/ykt_xszsqyydqk.json', subject,
            {draw: '2', start: String(offset), length: '30'})
        state.history = list(data.data, subject).map(item => {
            const row = list(item, subject)
            if (row.length < 6 || !text(row[4])) invalid(subject)
            const name = row.slice(1, 4).map(text).filter(Boolean).join(' · ')
            return {name, date: text(row[4]), amount: numberText(row[5], subject)}
        })
        const count = totalItems(data)
        state.hasMore = state.history.length > 0 && (count === undefined
            ? state.history.length === 30 : count > offset + state.history.length)
    } catch (error) {
        if (failure) throw failure
        if (page > 1) throw error
        state.historyUnavailable = true
        state.warnings.push('暂时无法取得用电记录，已保留当前电量。')
    }
    if (failure && !state.history.length) throw failure
    return state
}

const cardSystem = 'https://ecard.fudan.edu.cn/epay'

export async function loadCard(provider: CampusProvider, {start, end, page}: CardQuery): Promise<Card> {
    isoDate(start)
    isoDate(end)
    const days = (Date.parse(end) - Date.parse(start)) / 86400000
    if (days < 0 || days > 31) throw new Error('请按先后顺序选择日期，起止日相差不能超过 31 天。')
    if (!Number.isInteger(page) || page < 1 || page > 9999) throw new Error('消费记录页码无效。')
    const subject = '校园卡流水'
    await read(provider, cardSystem, subject)
    const xml = await read(provider, cardSystem + '/consume/query', subject, {
        aaxmlrequest: 'true', pageNo: String(page), tabNo: '1', 'pager.offset': '10', tradename: '',
        starttime: start, endtime: end, timetype: '1', _tradedirect: 'on', _csrf: 'session'
    })
    const fragments = [...xml.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)].map(match => match[1])
    const tables = elements(parseDocument(fragments.join('')), 'tbody')
    const records: Card['records'] = []
    const empty = /暂无(?:相关|消费|交易)?(?:数据|记录)|(?:未|没有)查询到|无(?:消费|交易)记录/.test(xml)
    if (!tables.length && !empty) invalid(subject)
    for (const body of tables) {
        for (const row of children(body, 'tr')) {
            const fields = children(row, 'td')
            if (!fields.length || fields.length === 1 && empty) continue
            if (fields.length < 4) invalid(subject)
            const parts = fields[0].children.map(node => {
                if ('data' in node) return node.type === 'text' ? node.data.trim() : ''
                return 'attribs' in node ? content(node) : ''
            })
            const time = parts.filter(Boolean).join(' ').replace(/[./]/g, '-')
            if (!/^\d{4}-\d{1,2}-\d{1,2}\s+\d{1,2}:\d\d(?::\d\d)?$/.test(time)) invalid(subject)
            const raw = content(fields[3]).replace(/[¥￥元,\s]/g, '').replace(/^[−－]/, '-').replace(/^＋/, '+')
            const type = content(children(fields[1], 'span')[0] ?? fields[1])
            const amount = numberText(raw, subject)
            const sign = /^[+-]/.test(amount) ? '' : /退款|退费|充值|补助/.test(type) ? '+' : /消费|扣费|支付/.test(type) ? '-' : ''
            records.push({time, type, location: content(fields[2]), payment: sign + amount})
        }
    }
    const total = /<\/b>\s*\/\s*(\d{1,4})\s*页/i.exec(xml) ?? /共\s*(\d{1,4})\s*页/.exec(xml)
    const pages = Math.max(1, Number(total?.[1] ?? 1))
    if (!total && (page > 1 || records.length >= 10)) invalid('校园卡分页')
    if (page > pages) throw new Error('消费记录页数已变化，请从第一页重新查询。')
    return {records, pages}
}
