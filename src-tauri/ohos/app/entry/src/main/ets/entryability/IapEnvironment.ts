export const allowStoreAction = async (
  action: string,
  debug: boolean,
  sandbox: boolean,
  activated: () => Promise<boolean>,
): Promise<boolean> => {
  if (!sandbox)
    return !debug || action !== 'buy'
  if (!debug)
    return false
  try {
    return await activated() === true
  }
  catch {
    return false
  }
}

export const storeFailure = (code: number): string => {
  switch (code) {
    case 801:
    case 1001860065:
      return 'storeUnsupported'
    case 1001860050:
      return 'storeSignIn'
    case 1001860002:
      return 'storeAuthorization'
    case 1001860003:
      return 'storeProduct'
    case 1001860007:
    case 1001860054:
      return 'storeRegion'
    case 1001860005:
      return 'storeNetwork'
    case 1001860004:
      return 'storeBusy'
    default:
      return 'storeUnavailable'
  }
}

type StoreError = { code?: number }

// A catalog read has its own account and territory checks. The extra environment
// probe is required for checkout, where a failure must stop the transaction.
export const queryStoreOffers = async <T>(
  checkout: boolean,
  environment: () => Promise<void>,
  query: () => Promise<T>,
): Promise<T> => {
  if (checkout) {
    await environment()
    return query()
  }
  try {
    return await query()
  }
  catch (error) {
    if (storeFailure((error as StoreError)?.code ?? 0) !== 'storeNetwork')
      throw error
    await new Promise<void>(resolve => setTimeout(resolve, 600))
    return query()
  }
}
