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
