import type { InjectionKey, Ref, ShallowRef } from 'vue'
import type { Layout, TabId } from '../../shared/contracts'
import type { Edge } from './panes'

// 패널 나무의 각 가지가 배치를 바꿀 때 쓰는 통로. 배치의 주인은 Workspace 하나다.
export interface PaneController {
  layout: Readonly<ShallowRef<Layout | undefined>>
  dragging: Ref<TabId>
  label(tab: TabId): string
  choices(): { value: TabId; label: string }[]
  /** 이 탭을 떼어 새 패널로 나눌 수 있는지. 탭이 하나뿐이거나 배치 한도에 닿으면 false */
  splittable(tab: TabId, paneId: string): boolean
  activate(tab: TabId): void
  open(tab: TabId, paneId?: string): void
  close(tab: TabId): void
  move(tab: TabId, paneId: string, edge: Edge): void
  resize(path: ('first' | 'second')[], ratio: number): void
  maximize(paneId: string | null): void
}
export const controllerKey: InjectionKey<PaneController> = Symbol('panes')
