import { api } from '../core.js';
import { store } from '../state.js';
import { hostChoice, message, post, query, resolvedHost, t as translate } from './shared.js';
import { actions } from '../actions.js';

export const todoFlowActions = {
  async submitTodoReply(id, replyText, mode = 'complete') {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos', {
        action: 'reply',
        id,
        reply_text: String(replyText ?? ''),
        mode,
      });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? 'failed' } });
        return false;
      }
      store.set('todos', { saving: false, ...(res.summary ? { summary: res.summary } : null) });
      await actions.loadTodos();
      return true;
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
      return false;
    }
  },

  async uploadTodoAttachment(todoId, file) {
    if (!file) return false;
    if (file.size > 20 * 1024 * 1024) {
      store.set('todos', { note: { tone: 'bad', text: '单个附件不能超过 20MB' } });
      return false;
    }
    store.set('todos', { saving: true, note: null });
    try {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result ?? '');
          const comma = result.indexOf(',');
          resolve(comma >= 0 ? result.slice(comma + 1) : result);
        };
        reader.onerror = () => reject(new Error('读取文件失败'));
        reader.readAsDataURL(file);
      });
      const res = await post('/spark-dash/api/todos/attachments', {
        action: 'upload',
        todo_id: todoId,
        filename: file.name || 'attachment.bin',
        mime: file.type || '',
        content_base64: base64,
      });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? '上传失败' } });
        return false;
      }
      store.set('todos', { saving: false });
      await actions.loadTodos();
      return true;
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
      return false;
    }
  },

  async deleteTodoAttachment(attId) {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos/attachments', { action: 'delete', id: attId });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? '删除失败' } });
        return false;
      }
      store.set('todos', { saving: false });
      await actions.loadTodos();
      return true;
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
      return false;
    }
  },

  async transferTodo(id, to, note = '') {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos', { action: 'transfer', id, to, note });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? '转交失败' } });
        return false;
      }
      store.set('todos', { saving: false, ...(res.summary ? { summary: res.summary } : null) });
      await actions.loadTodos();
      return true;
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
      return false;
    }
  },

  async cancelTodoTransfer(id) {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos', { action: 'cancel_transfer', id });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? '撤回失败' } });
        return;
      }
      store.set('todos', { saving: false, ...(res.summary ? { summary: res.summary } : null) });
      await actions.loadTodos();
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  async acceptTodoTransfer(id) {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos', { action: 'accept_transfer', id });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? '接收失败' } });
        return;
      }
      store.set('todos', { saving: false, ...(res.summary ? { summary: res.summary } : null) });
      await actions.loadTodos();
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  async rejectTodoTransfer(id, note = '') {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos', { action: 'reject_transfer', id, note });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? '退回失败' } });
        return;
      }
      store.set('todos', { saving: false, ...(res.summary ? { summary: res.summary } : null) });
      await actions.loadTodos();
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  /** REQ-025: add a lightweight progress comment on a todo or project item. */
  async addComment(targetType, targetId, content) {
    const clean = String(content ?? '').trim();
    if (!clean) return { ok: false, error: 'comment is required' };
    try {
      const res = await post('/spark-dash/api/comments', {
        action: 'add',
        target_type: targetType,
        target_id: targetId,
        content: clean,
      });
      if (!res?.ok) return { ok: false, error: res?.error ?? 'failed' };
      if (targetType === 'todo') await actions.loadTodos();
      else {
        const sel = store.get('projects').selectedId;
        if (sel) await actions.loadProjectInbox(sel);
      }
      return { ok: true, comment: res.comment, comments: res.comments ?? [] };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  },

  async deleteComment(commentId, targetType) {
    try {
      const res = await post('/spark-dash/api/comments', { action: 'delete', id: commentId });
      if (!res?.ok) return { ok: false, error: res?.error ?? 'failed' };
      if (targetType === 'todo') await actions.loadTodos();
      else {
        const sel = store.get('projects').selectedId;
        if (sel) await actions.loadProjectInbox(sel);
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  },
};
