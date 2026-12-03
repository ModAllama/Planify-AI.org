// Arabic UI catalog. Each chunk is registered on its own: one bad message must not hide the others.
import { registerMessages } from '@pascal-app/core'
import { AR_APP } from './ar-catalog/app'
import { AR_EDITOR1 } from './ar-catalog/editor1'
import { AR_EDITOR2 } from './ar-catalog/editor2'
import { AR_EDITOR3 } from './ar-catalog/editor3'
import { AR_EDITOR4 } from './ar-catalog/editor4'
import { AR_EDITOR5 } from './ar-catalog/editor5'
import { AR_EDITOR6 } from './ar-catalog/editor6'
import { AR_VIEWER1 } from './ar-catalog/viewer1'
import { AR_NODE1 } from './ar-catalog/node1'
import { AR_NODE2 } from './ar-catalog/node2'
import { AR_NODE3 } from './ar-catalog/node3'
import { AR_NODE4 } from './ar-catalog/node4'
import { AR_NODE5 } from './ar-catalog/node5'
import { AR_NODE6 } from './ar-catalog/node6'
import { AR_NODE7 } from './ar-catalog/node7'

const CHUNKS: Record<string, string>[] = [AR_APP, AR_EDITOR1, AR_EDITOR2, AR_EDITOR3, AR_EDITOR4, AR_EDITOR5, AR_EDITOR6, AR_VIEWER1, AR_NODE1, AR_NODE2, AR_NODE3, AR_NODE4, AR_NODE5, AR_NODE6, AR_NODE7]

let done = false

/** Registers every Arabic chunk. A chunk that fails to compile is retried message by message. */
export function registerArabicCatalog(): void {
  if (done) return
  done = true
  for (const chunk of CHUNKS) {
    void registerMessages('ar', '', chunk).catch(() => {
      for (const [key, message] of Object.entries(chunk)) {
        void registerMessages('ar', '', { [key]: message }).catch(() => {})
      }
    })
  }
}
