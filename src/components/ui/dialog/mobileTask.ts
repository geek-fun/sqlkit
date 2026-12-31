import type { InjectionKey, ShallowRef } from 'vue'

export const taskTitleTarget: InjectionKey<ShallowRef<HTMLElement | null>> = Symbol('task-title')
export const taskActionTarget: InjectionKey<ShallowRef<HTMLElement | null>> = Symbol('task-action')
