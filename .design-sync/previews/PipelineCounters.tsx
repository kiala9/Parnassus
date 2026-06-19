import { PipelineCounters } from '@muses/desktop'

export const Default = () => <PipelineCounters llmCallCount={12} cost={0.0342} />
export const HighVolume = () => <PipelineCounters llmCallCount={248} cost={1.8734} />
export const FreshRun = () => <PipelineCounters llmCallCount={0} cost={0} />
