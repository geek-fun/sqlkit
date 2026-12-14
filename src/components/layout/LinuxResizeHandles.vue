<script setup lang="ts">
import type { Window } from '@tauri-apps/api/window'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { computed } from 'vue'
import { usePlatform } from '@/composables/usePlatform'
import { useWindowControls } from '@/composables/useWindowControls'

type ResizeDirection = Parameters<Window['startResizeDragging']>[0]

// Linux undecorated windows get no native edge hit-testing, so thin invisible
// strips along the window edges start the native resize loop instead.
const GRAB = 6
const CORNER = 14
const GRAB_PX = `${GRAB}px`
const CORNER_PX = `${CORNER}px`

type HandleSpec = { direction: ResizeDirection, cursor: string, style: Record<string, string> }

const handles: HandleSpec[] = [
  {
    direction: 'North',
    cursor: 'n-resize',
    style: {
      top: '0',
      left: CORNER_PX,
      right: CORNER_PX,
      height: GRAB_PX,
    },
  },
  {
    direction: 'South',
    cursor: 's-resize',
    style: {
      bottom: '0',
      left: CORNER_PX,
      right: CORNER_PX,
      height: GRAB_PX,
    },
  },
  {
    direction: 'West',
    cursor: 'w-resize',
    style: {
      left: '0',
      top: CORNER_PX,
      bottom: CORNER_PX,
      width: GRAB_PX,
    },
  },
  {
    direction: 'East',
    cursor: 'e-resize',
    style: {
      right: '0',
      top: CORNER_PX,
      bottom: CORNER_PX,
      width: GRAB_PX,
    },
  },
  {
    direction: 'NorthWest',
    cursor: 'nw-resize',
    style: {
      top: '0',
      left: '0',
      width: CORNER_PX,
      height: CORNER_PX,
    },
  },
  {
    direction: 'NorthEast',
    cursor: 'ne-resize',
    style: {
      top: '0',
      right: '0',
      width: CORNER_PX,
      height: CORNER_PX,
    },
  },
  {
    direction: 'SouthWest',
    cursor: 'sw-resize',
    style: {
      bottom: '0',
      left: '0',
      width: CORNER_PX,
      height: CORNER_PX,
    },
  },
  {
    direction: 'SouthEast',
    cursor: 'se-resize',
    style: {
      bottom: '0',
      right: '0',
      width: CORNER_PX,
      height: CORNER_PX,
    },
  },
]

const { isLinux, platformReady } = usePlatform()
const { isMaximized, isFullscreen } = useWindowControls()
const active = computed(
  () => platformReady.value && isLinux.value && !isMaximized.value && !isFullscreen.value,
)

const startResize = (direction: ResizeDirection, event: MouseEvent) => {
  if (event.button !== 0)
    return
  event.preventDefault()
  void getCurrentWindow().startResizeDragging(direction)
}
</script>

<template>
  <Teleport to="body">
    <template v-if="active">
      <div
        v-for="handle in handles"
        :key="handle.direction"
        class="fixed z-[100000]"
        :style="{ ...handle.style, cursor: handle.cursor }"
        aria-hidden="true"
        @mousedown="startResize(handle.direction, $event)"
      />
    </template>
  </Teleport>
</template>
