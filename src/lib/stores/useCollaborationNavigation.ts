import { create } from 'zustand';

/** Workspace navigation is independent of terminal selection and dock layout. */
export const useCollaborationNavigation = create<{
  groupId: string | null;
  todoOpen: boolean;
  workspacesOpen: boolean;
  workspaceId: string | null;
  selectWorkspace: (id: string | null) => void;
  openWorkspaces: () => void;
  todoId: string | null;
  openTodos: () => void;
  selectTodo: (id: string | null) => void;
  view: 'tasks' | 'messages';
  drafts: Record<string, { content: string; targets: string[] | null }>;
  setDraft: (groupId: string, draft: { content: string; targets: string[] | null }) => void;
  open: (groupId: string, view?: 'tasks' | 'messages') => void;
  terminal: () => void;
}>(set => ({ workspaceId: null, selectWorkspace: workspaceId => set({ workspaceId }), workspacesOpen: false, openWorkspaces: () => set({ workspacesOpen: true, todoOpen: false, groupId: null }), todoOpen: false, todoId: null, openTodos: () => set({ todoOpen: true, groupId: null, workspacesOpen: false }), selectTodo: todoId => set({ todoId }), drafts: {}, setDraft: (id, draft) => set(state => ({ drafts: { ...state.drafts, [id]: draft } })), groupId: null, view: 'tasks', open: (groupId, view = 'tasks') => set({ groupId, view, todoOpen: false, workspacesOpen: false }), terminal: () => set({ groupId: null, todoOpen: false, workspacesOpen: false }) }));
