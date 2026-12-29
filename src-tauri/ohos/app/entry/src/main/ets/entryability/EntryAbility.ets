import { AbilityConstant, ConfigurationConstant, Want } from '@kit.AbilityKit'
import { window } from '@kit.ArkUI'
import { hilog } from '@kit.PerformanceAnalysisKit'
import { NativeAbility } from '@ohos-rs/ability'

import { handheld, service } from './SqlKitService'
import { sessionAsset } from './SessionAsset'

interface WindowBridge {
  setServiceCallback(handheld: boolean, callback: ((request: string) => Promise<string>) | null): void
  setSessionCallback(callback: ((operation: string) => Promise<string>) | null): void
  setExternalLinkCallback(callback: ((url: string) => Promise<boolean>) | null): void
  setTitleButtonArea(width: number, height: number): void
  setTitleThemeCallback(callback: ((dark: boolean) => void) | null): void
}

export default class EntryAbility extends NativeAbility {
  public moduleName: string = 'sqlkit_lib'
  public defaultPage: boolean = false
  public mode: 'xcomponent' | 'webview' = 'webview'
  private mainWindow?: window.Window
  private bridge?: WindowBridge
  private readonly openExternalLink = async (url: string): Promise<boolean> => {
    try {
      await this.context.openLink(url)
      return true
    } catch {
      hilog.warn(0, 'SqlKit', 'Unable to open browser')
      return false
    }
  }
  private readonly updateTheme = (dark: boolean): void => {
    try {
      this.mainWindow?.setDecorButtonStyle({
        colorMode: dark ? ConfigurationConstant.ColorMode.COLOR_MODE_DARK : ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT
      })
    } catch {
      hilog.warn(0, 'SqlKit', 'Using the default window button colors')
    }
  }
  private readonly updateButtons = (rect: window.TitleButtonRect): void => {
    // A hidden button group can still report the previous window width as its right offset.
    if (rect.width <= 0 || rect.height <= 0) {
      this.bridge?.setTitleButtonArea(0, 0)
      return
    }
    this.bridge?.setTitleButtonArea(Math.ceil(rect.width + rect.right), Math.ceil(rect.height + rect.top))
  }
  private initialized: Promise<void> = Promise.resolve()

  onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): Promise<void> {
    this.initialized = super.onCreate(want, launchParam)
    return this.initialized
  }

  async onWindowStageCreate(stage: window.WindowStage): Promise<void> {
    await this.initialized
    try {
      await stage.getMainWindowSync().setWindowLayoutFullScreen(false)
    } catch {
      hilog.warn(0, 'SqlKit', 'Using the default window layout')
    }
    await super.onWindowStageCreate(stage)
    try {
      const libraryName = `lib${this.moduleName}.so`
      const library: ESObject = await import(libraryName)
      this.bridge = (library.default ?? library) as WindowBridge
      this.bridge.setServiceCallback(handheld(), async (request: string): Promise<string> => service(this.context, request))
      this.bridge.setSessionCallback(sessionAsset)
      this.bridge.setExternalLinkCallback(this.openExternalLink)
    } catch {
      hilog.warn(0, 'SqlKit', 'Window bridge unavailable')
    }
    try {
      await stage.loadContent('pages/Index')
    } catch (error) {
      throw new Error(`Failed to load the SqlKit workspace: ${String(error)}`)
    }
    if (!handheld()) await this.configureWindow(stage)
  }

  private async configureWindow(stage: window.WindowStage): Promise<void> {
    try {
      const win = stage.getMainWindowSync()
      if (!this.bridge) return
      this.mainWindow = win
      win.on('windowTitleButtonRectChange', this.updateButtons)
      this.bridge.setTitleThemeCallback(this.updateTheme)
      win.setWindowDecorHeight(40)
      this.updateButtons(win.getTitleButtonRect())
      win.setWindowDecorVisible(false)
    } catch {
      this.stopTrackingButtons()
      this.bridge?.setTitleButtonArea?.(0, 0)
      hilog.warn(0, 'SqlKit', 'Using the system window title bar')
    }
  }

  private stopTrackingButtons(): void {
    this.bridge?.setTitleThemeCallback?.(null)
    try {
      this.mainWindow?.off('windowTitleButtonRectChange', this.updateButtons)
    } catch {
      hilog.debug(0, 'SqlKit', 'Window already closed')
    }
    this.mainWindow = undefined
  }

  onWindowStageDestroy(): void {
    this.bridge?.setServiceCallback(handheld(), null)
    this.bridge?.setSessionCallback(null)
    this.bridge?.setExternalLinkCallback(null)
    this.stopTrackingButtons()
  }
}
