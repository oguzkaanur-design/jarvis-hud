import { describe, expect, test } from 'bun:test'
import {
  normalizeKorbItems,
  normalizeKorbSnapshot,
} from '../src/client/korb'

describe('native Korb snapshot', () => {
  test('keeps the list, pantry, Pfand and signed cash rows', () => {
    const snapshot = normalizeKorbSnapshot({
      updatedAt: 1_700_000_000_000,
      items: [
        {
          id: 7,
          name: 'Süt',
          qty: 2,
          done: false,
          unit: 'Litre',
          store: 'Aldi',
          price: 1.29,
        },
      ],
      pantry: [
        {
          id: 3,
          name: 'Ekmek',
          qty: 0,
          min: 1,
          unit: 'Adet',
          expiry: 1_700_100_000_000,
          price: 2.49,
        },
      ],
      pfand: [
        {
          id: 9,
          label: 'Şişe',
          unitAmount: 0.25,
          qty: 4,
          returned: false,
          total: 1,
        },
      ],
      money: [
        {
          id: 2,
          account: 'CASH',
          amount: -3.5,
          note: 'Kahve',
          createdAt: 1_700_000_000_000,
        },
      ],
      history: [],
      stores: [],
      categories: [],
    })

    expect(snapshot?.items[0]).toMatchObject({
      id: '7',
      name: 'Süt',
      qty: 2,
      unit: 'Litre',
      store: 'Aldi',
      price: 1.29,
    })
    expect(snapshot?.pantry[0]).toMatchObject({
      name: 'Ekmek',
      qty: 0,
      min: 1,
      expiry: 1_700_100_000_000,
    })
    expect(snapshot?.pfand[0]).toMatchObject({
      label: 'Şişe',
      qty: 4,
      total: 1,
      returned: false,
    })
    expect(snapshot?.money[0]).toMatchObject({
      account: 'CASH',
      amount: -3.5,
      note: 'Kahve',
    })
  })

  test('drops malformed rows and caps a large saved list', () => {
    const many = Array.from({ length: 250 }, (_, index) => ({
      name: `Ürün ${index}`,
    }))
    const items = normalizeKorbItems([...many, { name: '' }, null, 'süt'])

    expect(items).toHaveLength(200)
    expect(items[0]?.name).toBe('Ürün 0')
    expect(normalizeKorbSnapshot('not-json')).toBeNull()
    expect(normalizeKorbSnapshot({ pantry: [{ name: '' }] })?.pantry).toEqual([])
  })

  test('normalizes a native item id and keeps the list order', () => {
    const snapshot = normalizeKorbSnapshot({
      items: [
        { id: 2, name: 'Ekmek', qty: 1 },
        { id: 1, name: 'Süt', qty: 3 },
      ],
    })

    expect(snapshot?.items.map((item) => item.id)).toEqual(['2', '1'])
  })
})
