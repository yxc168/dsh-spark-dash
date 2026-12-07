/**
 * Benchmark: measure 128K prefill and decode on the running endpoint, and keep
 * the last few runs so a regression is visible without a spreadsheet.
 */
import { h, kb, secs, tps } from '../core.js';
import { S, kvRows, sectionEl } from '../ui.js';
import { useSlice } from '../state.js';

function BenchBody({ ctx }) {
  const { t, actions } = ctx;
  const bench = useSlice('bench');
  const endpoint = useSlice('status').row?.endpoint;
  const section = sectionEl;
  const kv = kvRows;

  return h(
    'div',
    null,
    section(
      t('tabBench'),
      h(
        'div',
        { style: { display: 'flex', gap: 10, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' } },
        h(
          'button',
          { type: 'button', className: 'sd-btn sd-btn-primary', style: S.primary, onClick: () => void actions.runBench(), disabled: bench.busy || !endpoint },
          bench.busy ? t('benchRunning') : t('benchRun')
        ),
        h('span', { style: S.dim }, t('benchHint'))
      ),
      bench.error ? h('div', { style: S.err }, `${t('error')}: ${bench.error}`) : null,
      bench.run
        ? kv([
            [
              `${t('prefill')}`,
              `${tps(bench.run.prefill?.tokensPerSecond)} tok/s · ${bench.run.prefill?.promptTokens ?? '?'} ${t('promptTokens')} (${t('requested')} ${bench.run.targetContextTokens}) · ${t('ttft')} ${secs(bench.run.prefill?.ttftMs)}`,
            ],
            [`${t('decode')}`, `${tps(bench.run.decode?.tokensPerSecond)} tok/s · concurrency ${bench.run.decode?.concurrency ?? 1}`],
            [t('model'), `${bench.run.model} @ ${bench.run.baseURL}`],
          ])
        : h('div', { style: S.dim }, t('benchEmpty'))
    ),
    bench.history.length > 0
      ? section(
          t('history'),
          h(
            'table',
            { style: S.table },
            h('thead', null, h('tr', null, [t('prefill'), t('decode'), t('context'), t('model'), 'time'].map((label) => h('th', { key: label, style: S.th }, label)))),
            h(
              'tbody',
              null,
              bench.history.slice(0, 8).map((run) =>
                h(
                  'tr',
                  { key: String(run.at) },
                  h('td', { style: S.td }, `${tps(run.prefill?.tokensPerSecond)} tok/s`),
                  h('td', { style: S.td }, `${tps(run.decode?.tokensPerSecond)} tok/s`),
                  h('td', { style: S.td }, kb(run.targetContextTokens)),
                  h('td', { style: S.td }, h('span', { style: S.mono }, run.model ?? '—')),
                  h('td', { style: S.td }, h('span', { style: S.dim }, new Date(run.at).toLocaleTimeString()))
                )
              )
            )
          )
        )
      : null
  );
}

export const BENCH = {
  id: 'bench',
  needs: 'tab.bench',
  label: (t) => t('tabBench'),
  render: (ctx) => h(BenchBody, { ctx }),
};
