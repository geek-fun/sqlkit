import type { PaidFeature } from '../../common'
import { openAccount } from '@/mobile/account'
import { isMobile, isOhos } from '@/mobile/platform'

export type UpgradeDialogOptions = { coverCta?: boolean }

type OpenUpgradeDialogFn = ((feature?: PaidFeature, options?: UpgradeDialogOptions) => void) | null

let openUpgradeDialogFn: OpenUpgradeDialogFn = null

export function registerUpgradeDialog(fn: OpenUpgradeDialogFn): void {
  openUpgradeDialogFn = fn
}

export function openUpgradeDialog(feature?: PaidFeature, options?: UpgradeDialogOptions): void {
  if (isMobile || isOhos)
    return openAccount(isMobile ? 'manage' : 'billing')
  if (openUpgradeDialogFn) {
    openUpgradeDialogFn(feature, options)
  }
}
