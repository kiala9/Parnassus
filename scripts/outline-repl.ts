import * as readline from 'node:readline/promises'
import { stdin as input, stdout as output } from 'node:process'
import { join } from 'node:path'
import {
  createEmptyOutlineDocument,
  loadOutline,
  saveOutline,
  createNode,
  updateSynopsis,
  certifySynopsis,
  addPlan,
  getNode,
  getChildren
} from '../packages/writing-core/src/outline/index.ts'
import type { OutlineDocument, OutlineNode, OutlineNodePlan } from '../packages/writing-contracts/src/index.ts'

const rl = readline.createInterface({ input, output })

let currentDoc: OutlineDocument | null = null
let bookRoot = join(process.cwd(), 'demo-book')

function printTree(doc: OutlineDocument, nodeId: string, depth = 0) {
  const node = getNode(doc, nodeId)
  if (!node) return

  const indent = '  '.repeat(depth)
  const isStale = doc.staleNodes.includes(nodeId)
  const statusInfo = isStale ? '[STALE] ' : ''
  const reviewState = node.synopsis?.reviewState || 'none'
  const planInfo = node.activePlanId ? `[Plan: ${node.activePlanId}]` : ''
  const pipelineChap = node.type === 'chapter' && 'pipelineChapter' in node ? `(Chap ${node.pipelineChapter})` : ''

  console.log(`${indent}- [${node.type}] ${node.title} ${pipelineChap} | Rev: ${reviewState} ${statusInfo}${planInfo} (ID: ${node.id})`)

  if (node.synopsis && node.synopsis.beats.length > 0) {
    node.synopsis.beats.forEach((beat: any, idx: number) => {
      console.log(`${indent}  Beat ${idx + 1}: ${beat.summary}`)
    })
  }

  const children = getChildren(doc, nodeId)
  for (const child of children) {
    printTree(doc, child.id, depth + 1)
  }
}

async function main() {
  console.log("Welcome to Outline REPL!")
  console.log("Type 'help' for commands.")

  while (true) {
    const answer = await rl.question('> ')
    const args = answer.trim().split(' ')
    const cmd = args[0]

    try {
      if (cmd === 'exit' || cmd === 'quit') {
        break
      } else if (cmd === 'help') {
        console.log(`Commands:
  create <title>
  load <bookRoot>
  save
  setroot <bookRoot>
  tree
  addnode <parentId> <type: volume|chapter|scene> <title>
  beats <nodeId> <summary>
  certify <nodeId> <notes>
  plan <nodeId> <memo>`)
      } else if (cmd === 'create') {
        const title = args.slice(1).join(' ') || 'Untitled'
        currentDoc = createEmptyOutlineDocument(title)
        console.log(`Created new document. Version: ${currentDoc.version}`)
      } else if (cmd === 'setroot') {
        bookRoot = args[1]
        console.log(`Book root set to ${bookRoot}`)
      } else if (cmd === 'load') {
        const root = args[1] || bookRoot
        const doc = await loadOutline(root)
        if (doc) {
          currentDoc = doc
          bookRoot = root
          console.log("Loaded successfully.")
        } else {
          console.log("No outline found.")
        }
      } else if (cmd === 'save') {
        if (!currentDoc) {
          console.log("No active document.")
          continue
        }
        await saveOutline(bookRoot, currentDoc)
        console.log(`Saved to ${bookRoot}/.swarm/outline.json`)
      } else if (cmd === 'tree') {
        if (!currentDoc) {
          console.log("No active document.")
          continue
        }
        console.log(`=== ${currentDoc.bookTitle} (Version ${currentDoc.version}) ===`)
        printTree(currentDoc, 'root')
      } else if (cmd === 'addnode') {
        if (!currentDoc) { console.log("No doc."); continue }
        const parentId = args[1]
        const type = args[2] as 'volume' | 'chapter' | 'scene'
        const title = args.slice(3).join(' ')
        
        const nodeBase: any = { type, title, children: [] }
        if (type === 'chapter') {
          nodeBase.pipelineChapter = Date.now() % 1000
        }
        
        currentDoc = createNode(currentDoc, parentId, nodeBase)
        console.log("Node added.")
      } else if (cmd === 'beats') {
        if (!currentDoc) { console.log("No doc."); continue }
        const nodeId = args[1]
        const summary = args.slice(2).join(' ')
        currentDoc = updateSynopsis(currentDoc, nodeId, {
          beats: [{ id: 'beat-' + Date.now(), summary, contextRefs: [] }]
        })
        console.log("Synopsis updated.")
      } else if (cmd === 'certify') {
        if (!currentDoc) { console.log("No doc."); continue }
        const nodeId = args[1]
        const notes = args.slice(2).join(' ')
        currentDoc = certifySynopsis(currentDoc, nodeId, 'user', notes)
        console.log("Synopsis certified.")
      } else if (cmd === 'plan') {
        if (!currentDoc) { console.log("No doc."); continue }
        const nodeId = args[1]
        const memo = args.slice(2).join(' ')
        currentDoc = addPlan(currentDoc, nodeId, {
          id: 'plan-' + Date.now(),
          nodeId,
          memo,
          goal: memo,
          threadRefs: [],
          status: 'draft',
          source: 'user',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        } as OutlineNodePlan)
        console.log("Plan added.")
      } else if (cmd) {
        console.log("Unknown command. Type 'help'.")
      }
    } catch (e) {
      console.error("Error:", (e as Error).message)
    }
  }

  rl.close()
}

main()
