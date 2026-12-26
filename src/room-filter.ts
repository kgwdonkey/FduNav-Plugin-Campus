import type {Room} from './data/types.ts'

export function roomView(data: Room[], start: number, end: number, seats: string) {
    const count = data.reduce((max, room) => Math.max(max, room.busy.length), 0)
    const first = start > 0 && start <= count ? start : 0
    const last = first ? Math.min(count, Math.max(first, end)) : 0
    const slots = Array.from({length: count}, (_, i): [string, string] => [String(i + 1), '第 ' + (i + 1) + ' 节'])
    const rooms = data.filter(room => (!seats || (room.seats ?? 0) >= Number(seats)) &&
        (!first || (room.busy.length >= last && !room.busy.slice(first - 1, last).some(Boolean))))
    return {slots, rooms, first, last}
}
