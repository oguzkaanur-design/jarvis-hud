import { describe, expect, test } from 'bun:test'
import {
  createKorbActions,
  normalizeKorbItems,
  normalizeKorbSnapshot,
} from '../src/client/korb'
import type { KorbWriteBridge } from '../src/client/korb'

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

describe('native Korb writes', () => {
  test('stays unavailable in a browser or an older APK', () => {
    expect(createKorbActions(undefined, () => {})).toBeUndefined()
    const oldBridge = { addShoppingItem: () => 'ok:1' }
    expect(
      createKorbActions(oldBridge as KorbWriteBridge, () => {}),
    ).toBeUndefined()
  })

  test('routes every edit through the bridge and refreshes on success', () => {
    const calls: string[] = []
    const bridge: KorbWriteBridge = {
      addKorbPantryItem: (...args) => {
        calls.push(`pantry-add:${args.join('|')}`)
        return 'ok:9'
      },
      setKorbPantryQty: (id, qty) => {
        calls.push(`pantry-qty:${id}:${qty}`)
        return 'ok'
      },
      deleteKorbPantryItem: (id) => {
        calls.push(`pantry-delete:${id}`)
        return 'ok'
      },
      addKorbPantryToList: (id) => {
        calls.push(`pantry-list:${id}`)
        return 'ok'
      },
      addKorbPfandEntry: (label, unitAmount, qty) => {
        calls.push(`pfand-add:${label}:${unitAmount}:${qty}`)
        return 'ok:2'
      },
      setKorbPfandQty: (id, qty) => {
        calls.push(`pfand-qty:${id}:${qty}`)
        return 'ok'
      },
      deleteKorbPfandEntry: (id) => {
        calls.push(`pfand-delete:${id}`)
        return 'ok'
      },
      cashInKorbPfand: (id) => {
        calls.push(`pfand-cash:${id}`)
        return 'ok:25'
      },
      cashInAllKorbPfand: () => {
        calls.push('pfand-cash-all')
        return 'ok:100'
      },
      clearReturnedKorbPfand: () => {
        calls.push('pfand-clear')
        return 'ok'
      },
      addKorbMoneyEntry: (account, amount, note) => {
        calls.push(`money-add:${account}:${amount}:${note}`)
        return 'ok:4'
      },
      deleteKorbMoneyEntry: (id) => {
        calls.push(`money-delete:${id}`)
        return 'ok'
      },
      openKorbReceipt: () => {
        calls.push('scan-receipt')
      },
      openKorbBarcode: () => {
        calls.push('scan-barcode')
      },
    }
    let refreshes = 0
    const actions = createKorbActions(bridge, () => {
      refreshes++
    })
    expect(actions).toBeDefined()
    if (!actions) return

    expect(
      actions.addPantry({
        name: 'Süt',
        qty: 2,
        min: 1,
        unit: 'Litre',
        expiry: 1_700_000_000_000,
      }),
    ).toBe(true)
    actions.setPantryQty('3', 4)
    actions.deletePantry('3')
    actions.pantryToList('3')
    expect(
      actions.addPfand({ label: 'Şişe', unitAmount: 0.25, qty: 4 }),
    ).toBe(true)
    actions.setPfandQty('9', 5)
    actions.deletePfand('9')
    actions.cashInPfand('9')
    actions.cashInAllPfand()
    actions.clearReturnedPfand()
    expect(
      actions.addMoney({ account: 'BANK', amount: -12.5, note: 'Market' }),
    ).toBe(true)
    actions.deleteMoney('4')
    actions.scanReceipt?.()
    actions.scanBarcode?.()

    expect(calls).toEqual([
      'pantry-add:Süt|2|1|1700000000000|Litre',
      'pantry-qty:3:4',
      'pantry-delete:3',
      'pantry-list:3',
      'pfand-add:Şişe:0.25:4',
      'pfand-qty:9:5',
      'pfand-delete:9',
      'pfand-cash:9',
      'pfand-cash-all',
      'pfand-clear',
      'money-add:BANK:-12.5:Market',
      'money-delete:4',
      'scan-receipt',
      'scan-barcode',
    ])
    expect(refreshes).toBe(12)
  })

  test('keeps the form open and skips the refresh when the bridge fails', () => {
    let result = 'error:save'
    let refreshes = 0
    const bridge: KorbWriteBridge = {
      addKorbPantryItem: () => result,
      setKorbPantryQty: () => result,
    }
    const actions = createKorbActions(bridge, () => {
      refreshes++
    })
    expect(actions).toBeDefined()
    if (!actions) return

    expect(actions.scanReceipt).toBeUndefined()
    expect(actions.scanBarcode).toBeUndefined()
    const draft = { name: 'Un', qty: 1, min: 0, unit: 'kg', expiry: null }
    expect(actions.addPantry(draft)).toBe(false)
    actions.setPantryQty('1', 2)
    expect(refreshes).toBe(0)

    result = 'ok'
    expect(actions.addPantry(draft)).toBe(true)
    expect(refreshes).toBe(1)
  })
})
