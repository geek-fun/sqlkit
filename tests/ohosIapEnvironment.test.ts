import { allowStoreAction, queryStoreOffers, storeFailure } from '../src-tauri/ohos/app/entry/src/main/ets/entryability/IapEnvironment'

it('can browse the Huawei catalog independently of a failing PC environment probe', async () => {
  const probe = jest.fn().mockRejectedValue({ code: 801 })
  const query = jest.fn().mockResolvedValue(['monthly', 'yearly'])
  await expect(queryStoreOffers(false, probe, query)).resolves.toEqual(['monthly', 'yearly'])
  expect(probe).not.toHaveBeenCalled()
  await expect(queryStoreOffers(true, probe, query)).rejects.toMatchObject({ code: 801 })
  expect(query).toHaveBeenCalledTimes(1)
})

it('retries a read once after a store network error and preserves the final error', async () => {
  const network = { code: 1001860005 }
  const probe = jest.fn()
  const query = jest.fn().mockRejectedValueOnce(network).mockResolvedValueOnce(['monthly'])
  await expect(queryStoreOffers(false, probe, query)).resolves.toEqual(['monthly'])
  expect(query).toHaveBeenCalledTimes(2)
  const outage = jest.fn().mockRejectedValue(network)
  await expect(queryStoreOffers(false, probe, outage)).rejects.toBe(network)
  expect(outage).toHaveBeenCalledTimes(2)
  expect(probe).not.toHaveBeenCalled()
})

it.each([
  [true, 1001860005],
  [false, 1001860004],
  [false, 1001860050],
  [false, 801],
] as const)('does not replay a checkout or a non-network error (%s, %i)', async (checkout, code) => {
  const query = jest.fn().mockRejectedValue({ code })
  await expect(queryStoreOffers(checkout, jest.fn(), query)).rejects.toMatchObject({ code })
  expect(query).toHaveBeenCalledTimes(1)
})

it('does not accept a previously displayed quote at checkout', async () => {
  const probe = jest.fn().mockResolvedValue(undefined)
  const query = jest.fn().mockResolvedValueOnce(['monthly']).mockResolvedValueOnce([])
  await queryStoreOffers(false, probe, query)
  await expect(queryStoreOffers(true, probe, query)).resolves.toEqual([])
  expect(probe.mock.invocationCallOrder[0]).toBeLessThan(query.mock.invocationCallOrder[1])
})

it.each([
  [801, 'storeUnsupported'],
  [1001860065, 'storeUnsupported'],
  [1001860050, 'storeSignIn'],
  [1001860007, 'storeRegion'],
  [1001860054, 'storeRegion'],
  [1001860004, 'storeBusy'],
  [1001860005, 'storeNetwork'],
  [1001860002, 'storeAuthorization'],
  [1001860003, 'storeProduct'],
  [0, 'storeUnavailable'],
] as const)('maps Huawei code %i to a safe reason', (code, reason) => {
  expect(storeFailure(code)).toBe(reason)
})

it('checks sandbox status again at checkout and fails closed when the account changes', async () => {
  const probe = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  expect(await allowStoreAction('products', true, true, probe)).toBe(true)
  expect(await allowStoreAction('buy', true, true, probe)).toBe(false)
  expect(probe).toHaveBeenCalledTimes(2)
})

it.each([
  'products',
  'purchases',
  'buy',
  'manage',
])('blocks %s when the sandbox probe fails', async (action) => {
  const unavailable = jest.fn().mockRejectedValue(new Error('unavailable'))
  expect(await allowStoreAction(action, true, true, unavailable)).toBe(false)
})

it('keeps sandbox, ordinary debug and release cashier paths separate', async () => {
  const probe = jest.fn().mockResolvedValue(true)
  expect(await allowStoreAction('buy', false, true, probe)).toBe(false)
  expect(await allowStoreAction('buy', true, false, probe)).toBe(false)
  expect(await allowStoreAction('buy', false, false, probe)).toBe(true)
  expect(probe).not.toHaveBeenCalled()
  expect(await allowStoreAction('buy', true, true, probe)).toBe(true)
})
