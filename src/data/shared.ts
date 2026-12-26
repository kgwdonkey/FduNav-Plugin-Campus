import {DomUtils, parseDocument} from 'htmlparser2'
import type {Element} from 'domhandler'
import type {Sessions} from './types.ts'

export type Row = Record<string, unknown>

export function invalid(subject: string): never {
    throw new Error(subject + '的返回格式异常，请在校方网站核对。')
}

export function obj(value: unknown, subject: string): Row {
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(subject)
    return value as Row
}

export function list(value: unknown, subject: string): unknown[] {
    if (!Array.isArray(value)) invalid(subject)
    return value
}

export function text(value: unknown): string {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
    return typeof value === 'string' ? value.trim() : ''
}

export function numberText(value: unknown, subject: string): string {
    const raw = text(value)
    if (!/^[+-]?\d{1,10}(?:\.\d+)?$/.test(raw)) invalid(subject)
    return raw
}

export function isoDate(value: string) {
    if (!/^\d{4}-\d\d-\d\d$/.test(value) || !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString().slice(0, 10) !== value) throw new Error('请选择有效的日期。')
}

export function parse(raw: string, subject: string): unknown {
    try {
        return JSON.parse(raw)
    } catch {
        invalid(subject)
    }
}

export async function read(sessions: Sessions, url: string, subject: string, form?: Record<string, string>) {
    const result = await sessions.fetch({
        url, auth: 'fudan-uis', campus: true, responseType: 'text',
        ...form ? {method: 'POST', body: new URLSearchParams(form).toString()} : {method: 'GET'}
    })
    if (!result.ok) throw new Error(result.error || subject + '暂不可用。')
    const {status, ok, body} = result.data
    if (status === 401 || status === 403) throw new Error(subject + '需要重新认证或没有访问权限。')
    if (!ok || status < 200 || status >= 300) throw new Error(subject + '请求失败（HTTP ' + status + '）。')
    if (typeof body !== 'string' || body.length > 8 * 1024 * 1024) invalid(subject)
    if (/<input\b[^>]{0,500}\btype\s*=\s*['"]?password\b|<title[^>]*>[^<]*(?:统一身份认证|身份验证|登录)/i.test(body))
        throw new Error(subject + '需要完成学校身份验证。')
    return body
}

export async function readObject(sessions: Sessions, url: string, subject: string, form?: Record<string, string>) {
    const data = obj(parse(await read(sessions, url, subject, form), subject), subject)
    if (data.e != null && text(data.e) !== '0') throw new Error(subject + '暂不可用，请确认校方授权。')
    return data
}

export function elements(root: Element | ReturnType<typeof parseDocument>, name: string) {
    return DomUtils.findAll(node => node.name === name, root.children)
}

export function children(root: Element, name: string) {
    return root.children.filter((node): node is Element => DomUtils.isTag(node) && node.name === name)
}

export function content(node: Element) {
    return DomUtils.textContent(node).replace(/\s+/g, ' ').trim()
}

export function totalItems(data: Row) {
    const count = text(data.recordsFiltered ?? data.recordsTotal)
    return /^\d{1,8}$/.test(count) ? Number(count) : undefined
}
