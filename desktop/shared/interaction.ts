// 桌面只支持两种只读交互，页面不能指定工具、构造结果对象或改变内核的权限模式。
// 制作人：Moriarty_Dox
export type Interaction = { requestId: string; hostCallId: string } & (
  | { kind: 'question'; question: string; options: string[]; multiple: boolean; recommended?: number }
  | { kind: 'plan'; title: string; markdown: string }
)

export type InteractionReply =
  | { kind: 'answer'; indices: number[]; text: string }
  | { kind: 'accept' | 'skip' }
  | { kind: 'revise'; text: string }
