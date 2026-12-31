import { allowStoreAction } from '../src-tauri/ohos/app/entry/src/main/ets/entryability/IapEnvironment'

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
