import { SessionTab } from '@muses/desktop'

export const Standard = () => (
  <SessionTab title="第一章：退婚" isActive={false} onSelect={() => {}} onClose={() => {}} />
)

export const Active = () => (
  <SessionTab title="设定集：主要人物" isActive={true} onSelect={() => {}} onClose={() => {}} />
)
