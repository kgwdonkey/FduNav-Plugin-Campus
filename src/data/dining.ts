import {invalid, read} from './shared.ts'
import type {Dining, CampusProvider} from './types.ts'
import {campusNames} from './travel.ts'

function literals(raw: string) {
    const entries: string[] = []
    const next = /\s*(?:"([^"<>]{0,160})"|'([^'<>]{0,160})'|(\d{1,7}))\s*(,|$)/y
    while (next.lastIndex < raw.length) {
        const item = next.exec(raw)
        if (!item || entries.length >= 256) return null
        entries.push((item[1] ?? item[2] ?? item[3]).trim().replace(/\\n|\r?\n/g, ' · '))
        if (!item[4]) break
    }
    return entries
}

function hall(name: string) {
    if (/文图咖啡/.test(name)) return '文科图书馆'
    if (/旦苑/.test(name)) return '旦苑'
    if (/南苑/.test(name)) return '南苑食堂'
    if (/南区.*教工/.test(name)) return '南区教工食堂'
    if (/^南区/.test(name)) return '南区食堂'
    if (/^北区/.test(name)) return '北区食堂'
    return name.split(/ · |-/)[0]
}

function namedCampus(name: string) {
    if (/^(北区|南区|旦苑|南苑|文图)/.test(name)) return '邯郸'
    return campusNames.find(campus => name.startsWith(campus))
}

export async function loadDining(provider: CampusProvider): Promise<Dining[]> {
    const html = await read(provider, 'https://my.fudan.edu.cn/simple_list/stqk', '食堂就餐指数')
    const result = new Map<string, Dining>()
    let area = 0
    for (const script of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
        const arrays = [...script[1].matchAll(/\[([^\[\]]{0,20000})\]/g)].map(match => {
            const prefix = script[1].slice(Math.max(0, match.index - 64), match.index)
            const key = /(\w+)\s*[:=]\s*$/.exec(prefix)?.[1].toLowerCase() ?? ''
            return {key, data: literals(match[1].trim().replace(/,\s*$/, ''))}
        })
        for (let i = 0; i + 2 < arrays.length && area < campusNames.length; i++) {
            const names = arrays[i].data
            if (!names) continue
            if (!names.length && arrays[i + 1].data?.length === 0 && arrays[i + 2].data?.length === 0) {
                area++
                i += 2
                continue
            }
            if (!names.some(entry => /[\u3400-\u9fff]/.test(entry))) continue
            const numbers: {key: string; data: string[]}[] = []
            for (let j = i + 1; j < arrays.length; j++) {
                const {key, data} = arrays[j]
                if (!data?.length || !data.every(value => /^\d{1,7}$/.test(value))) break
                numbers.push({key, data})
            }
            if (!numbers.length) continue
            const current = numbers.filter(col => /^(?:cur|current)$/.test(col.key))
            const peak = numbers.filter(col => /^(?:peak|peaks|max)$/.test(col.key))
            const named = current.length === 1 && peak.length === 1
            if (!named && (numbers.length !== 2 || current.length || peak.length ||
                numbers.some(col => /(?:ids?|index|code)$/.test(col.key)))) invalid('食堂客流数据列')
            const recent = (named ? current[0] : numbers[0]).data
            const peaks = (named ? peak[0] : numbers[1]).data
            if (recent.length !== names.length || peaks.length !== names.length) invalid('食堂刷卡次数')
            const explicit = new Set(names.map(namedCampus).filter(Boolean))
            const group = explicit.size === 1 ? [...explicit][0] : campusNames[area]
            for (const [j, name] of names.entries()) {
                const campus = namedCampus(name) ?? group ?? campusNames[area]
                const key = campus + ':' + name
                const existing = result.get(key)
                const count = Number(recent[j])
                const high = Number(peaks[j])
                if (!name || count > high || existing && (existing.current !== count || existing.peak !== high))
                    invalid('食堂客流')
                result.set(key, {campus, hall: hall(name), name, current: count, peak: high})
            }
            area++
            i += numbers.length
        }
    }
    if (!result.size) {
        if (/仅在|非就餐|用餐时段|就餐时段/.test(html)) throw new Error('当前不在校方就餐数据开放时段。')
        invalid('食堂就餐指数')
    }
    return [...result.values()]
}
