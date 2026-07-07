// line-ledger.test.ts — RX-E11 baseline coordinate system (boss 拍板
// 2026-07-07): deleted lines RESERVE their parent number as ink rows,
// inserted lines ride 上邻行.x, unchanged lines keep parent numbers.
import { describe, expect, it } from 'vitest'
import { buildLineLedger } from './line-ledger'

describe('buildLineLedger', () => {
  it('identical texts: identity numbering, no delete rows', () => {
    const ledger = buildLineLedger(['甲', '乙', '丙'], ['甲', '乙', '丙'])!
    expect(ledger.labels).toEqual(['1', '2', '3'])
    expect(ledger.deleteRows).toEqual([])
  })

  it('pure insert: new lines take 上邻行.x, following lines keep parent numbers', () => {
    const ledger = buildLineLedger(
      ['甲', '乙', '丙'],
      ['甲', '乙', '插入一', '插入二', '丙'],
    )!
    expect(ledger.labels).toEqual(['1', '2', '2.1', '2.2', '3'])
    expect(ledger.deleteRows).toEqual([])
  })

  it('insert at the very top numbers 0.x', () => {
    const ledger = buildLineLedger(['甲'], ['新头', '甲'])!
    expect(ledger.labels).toEqual(['0.1', '1'])
  })

  it('pure delete: the parent number is reserved as an ink row at the exact position', () => {
    const ledger = buildLineLedger(
      ['甲', '要删的', '乙'],
      ['甲', '乙'],
    )!
    expect(ledger.labels).toEqual(['1', '3'])
    expect(ledger.deleteRows).toEqual([
      { label: '2', oldLine: 2, text: '要删的', afterDisplayLine: 1 },
    ])
  })

  it('delete at the very top renders before the first line (afterDisplayLine 0)', () => {
    const ledger = buildLineLedger(['被删头', '甲'], ['甲'])!
    expect(ledger.deleteRows).toEqual([
      { label: '1', oldLine: 1, text: '被删头', afterDisplayLine: 0 },
    ])
    expect(ledger.labels).toEqual(['2'])
  })

  it('modified line keeps its parent number (replace 1:1)', () => {
    const ledger = buildLineLedger(
      ['甲', '旧句子', '丙'],
      ['甲', '新句子', '丙'],
    )!
    expect(ledger.labels).toEqual(['1', '2', '3'])
    expect(ledger.deleteRows).toEqual([])
  })

  it('replace expanding one line into two: second new line is .x (决定 2)', () => {
    const ledger = buildLineLedger(
      ['甲', '旧句子', '丙'],
      ['甲', '新句子上', '新句子下', '丙'],
    )!
    expect(ledger.labels).toEqual(['1', '2', '2.1', '3'])
    expect(ledger.deleteRows).toEqual([])
  })

  it('replace shrinking two lines into one: surplus old line becomes a reserved row', () => {
    const ledger = buildLineLedger(
      ['甲', '旧上', '旧下', '丙'],
      ['甲', '新合并', '丙'],
    )!
    expect(ledger.labels).toEqual(['1', '2', '4'])
    expect(ledger.deleteRows).toEqual([
      { label: '3', oldLine: 3, text: '旧下', afterDisplayLine: 2 },
    ])
  })

  it('mixed document: numbering stays stable across multiple edit sites', () => {
    const parent = ['一', '二', '三', '四', '五']
    const shown = ['一', '插', '二', '四', '五改', '尾插']
    const ledger = buildLineLedger(parent, shown)!
    // 三 deleted (reserved 3), 插 = 1.1, 五改 modifies 五 (keeps 5), 尾插 = 5.1
    expect(ledger.labels).toEqual(['1', '1.1', '2', '4', '5', '5.1'])
    expect(ledger.deleteRows).toEqual([
      { label: '3', oldLine: 3, text: '三', afterDisplayLine: 3 },
    ])
  })
})

// boss 实机 2026-07-07: deleted stream scaffolding must not render ink rows
describe('buildLineLedger — stream artifact filtering', () => {
  it('deleted blank lines produce no rows (numbering still skips them)', () => {
    const ledger = buildLineLedger(['甲', '', '乙'], ['甲', '乙'])!
    expect(ledger.deleteRows).toEqual([])
    expect(ledger.labels).toEqual(['1', '3'])
  })

  it('deleted === SENTINEL === frames produce no rows', () => {
    const ledger = buildLineLedger(
      ['甲', '=== REVISION_END ===', ''],
      ['甲'],
    )!
    expect(ledger.deleteRows).toEqual([])
    expect(ledger.labels).toEqual(['1'])
  })
})
