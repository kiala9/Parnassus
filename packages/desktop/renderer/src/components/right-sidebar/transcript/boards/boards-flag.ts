// boards-flag.ts — component-level switch (spec D7). Read once per mount;
// toggled from devtools: localStorage.setItem('parnassus.boardsTranscript','1')
export function boardsTranscriptEnabled(): boolean {
  try {
    return window.localStorage.getItem('parnassus.boardsTranscript') === '1'
  } catch {
    return false
  }
}
