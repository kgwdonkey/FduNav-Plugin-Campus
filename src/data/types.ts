import type {Result} from '@host/plugin-sdk'

export interface CampusRequest {
    url: string
    method?: 'GET' | 'POST'
    body?: string
}

export interface CampusReply {
    ok: boolean
    status: number
    headers: Record<string, string>
    body: string
}

export interface CampusProvider {
    readCampus(input: CampusRequest): Promise<Result<CampusReply>>
}

export interface GradeQuery {
    graduate: boolean
    semester?: string
    username?: string
}

export interface Grade {
    code: string
    name: string
    type: string
    grade: string
    gp: string
    credits: string
    term: string
}

export interface Ranking {
    self: true
    major: string
    department: string
    year: string
    gpa: string
    credits: string
    rank: number | null
    percentile: string
    majorRank: number | null
    majorPercentile: string
}

export interface Grades {
    scoreUnavailable?: boolean
    semesters: {id: string; name: string}[]
    semester: string
    scores: Grade[]
    rankings: Ranking[]
    rankingCount?: number
    majorCount?: number
    warnings: string[]
}

export interface ClassroomQuery {
    building: string
    date: string
}

export interface Room {
    name: string
    seats: number | null
    busy: boolean[]
}

export interface Dorm {
    historyUnavailable?: boolean
    name: string
    available: string
    used: string
    updated: string
    history: {name: string; date: string; amount: string}[]
    hasMore: boolean
    warnings: string[]
}

export interface CardQuery {
    start: string
    end: string
    page: number
}

export interface Card {
    records: {time: string; type: string; location: string; payment: string}[]
    pages: number
}

export interface Dining {
    campus: string
    hall: string
    name: string
    current: number
    peak: number
}

export interface Bus {
    start: string
    end: string
    startTime: string
    endTime: string
    direction: '→' | '←' | '↔' | ''
    holiday: boolean
}

export interface Shuttle {
    rows: Bus[]
    source: string
    notice: string
    date: string
    predict: boolean
    holiday: boolean
}
