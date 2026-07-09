const HUMAN: Record<string, string> = {
  old_text_mismatch: '原文没对上',
  ambiguous_old_text: '原文有多处匹配',
  no_op_edit: '改了等于没改',
  invalid_arguments: '参数不合法',
  invalid_tool: '工具用错',
  not_an_edit_tool: '工具用错',
}

/** Unknown codes are returned as-is — error.code is a bare string, upstream/model can emit new values. */
export function humanError(code: string): string {
  return HUMAN[code] ?? code
}
