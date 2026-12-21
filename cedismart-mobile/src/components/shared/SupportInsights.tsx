import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp } from 'lucide-react-native';
import apiClient from '../../api/client';
import { formatGHS } from '../../utils/currency';
import { InsightMode, weekComparison, weekRanges } from '../../services/liveSupport';

type Palette = { surface: string; text: string; muted: string; border: string; accent: string; userBubble: string };
type Props = { userId: string; colors: Palette; initial?: InsightMode; onPrompt: (text: string) => void };
type Row = { name: string; amount: number; limit?: number; income?: number };
type Chart = { title: string; rows: Row[]; total?: number; previous?: number };
type Costs = { total: string; categories: { name: string; amount: string }[] };

export function SupportInsights({ userId, colors: c, initial, onPrompt }: Props) {
  const [mode, setMode] = useState<InsightMode>(initial || 'Spending');
  const [expanded, setExpanded] = useState(!!initial);
  const [selected, setSelected] = useState<number | null>(null);
  const range = weekRanges(new Date());
  const query = useQuery<Chart>({
    queryKey: ['support-insights', userId, mode, range.end],
    staleTime: 60000, retry: 1,
    queryFn: async ({ signal }) => {
      if (mode === 'Budgets') {
        const { data } = await apiClient.get<{ category: { name: string }; spent_amount: string; budgeted_amount: string }[]>('/budgets/current', { signal });
        return { title: 'This month’s budgets', rows: data.map(item => ({
          name: item.category.name, amount: Number(item.spent_amount), limit: Number(item.budgeted_amount),
        })) };
      }
      if (mode === 'Trends') {
        const { data } = await apiClient.get<{ months: { month: number; year: number; expense: string; income: string }[] }>('/reports/trends?months=6', { signal });
        return { title: 'Six months of spending', rows: data.months.map(m => ({
          name: new Date(m.year, m.month - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }),
          amount: Number(m.expense), income: Number(m.income),
        })) };
      }
      const get = (start_date: string, end_date: string) => apiClient.get<Costs>('/reports/categories', {
        params: { start_date, end_date, transaction_type: 'expense' }, signal,
      });
      const [current, prior] = await Promise.all([
        get(range.start, range.end), get(range.previousStart, range.previousEnd).catch(() => null),
      ]);
      return { title: 'Your spending this week', total: Number(current.data.total),
        previous: prior ? Number(prior.data.total) : undefined,
        rows: current.data.categories.map(item => ({ name: item.name, amount: Number(item.amount) }))
          .sort((a,b) => b.amount - a.amount) };
    },
  });
  const chart = query.data;
  const rows = chart?.rows ?? [];
  const peak = Math.max(1, ...rows.map(row => row.amount));
  const top = rows[0];
  const hint = top && chart?.total ? `${top.name} accounts for ${Math.round(top.amount * 100 / chart.total)}% of spending.` : '';
  return (
    <View style={[styles.box, { backgroundColor: c.surface, borderColor: c.border }]}>
      {expanded && <View style={[styles.tabs, { backgroundColor: c.userBubble }]}>
        {(['Spending', 'Trends', 'Budgets'] as const).map(tab => (
          <TouchableOpacity key={tab} accessibilityRole="tab" accessibilityState={{ selected: mode === tab }}
            style={[styles.tab, mode === tab && { backgroundColor: '#07634f' }]}
            onPress={() => { setSelected(null); setMode(tab); }}>
            <Text adjustsFontSizeToFit numberOfLines={1} style={{ color: mode === tab ? '#fff' : c.text, fontWeight: '600', fontSize: 13 }}>{tab}</Text>
          </TouchableOpacity>
        ))}
      </View>}
      {query.isLoading ? <ActivityIndicator color={c.accent} /> : !chart ?
        <TouchableOpacity onPress={() => void query.refetch()} accessibilityRole="button">
          <Text style={{ color: c.muted }}>Insights unavailable · Tap to retry</Text>
        </TouchableOpacity> : <>
          <Text style={[styles.heading, { color: c.muted }]}>{chart.title}</Text>
          {chart.total !== undefined && <>
            <Text style={[styles.amount, { color: c.text }]}>{formatGHS(chart.total)}</Text>
            {chart.previous !== undefined && <Text style={{ color: c.muted, fontSize: 13 }}>{weekComparison(chart.total, chart.previous)}</Text>}
            {!!hint && !expanded && <Text style={{ color: c.text }}>{hint}</Text>}
          </>}
          {expanded && !rows.length && <Text style={{ color: c.muted }}>{mode === 'Budgets' ? 'No budgets set for this month.' : 'No spending recorded for this period.'}</Text>}
          {expanded && rows.map((row, index) => {
            const fraction = row.amount / (row.limit || peak);
            const active = index === selected;
            const detail = row.limit !== undefined ? `${Math.round(fraction * 100)}% of ${formatGHS(row.limit)} used`
              : row.income !== undefined ? `Income ${formatGHS(row.income)} · Net ${formatGHS(row.income - row.amount)}`
                : `${Math.round(row.amount * 100 / (chart.total || 1))}% of this week’s spending`;
            return <TouchableOpacity key={index} accessibilityRole="button" accessibilityState={{ expanded: active }}
              onPress={() => setSelected(active ? null : index)} style={{ gap: 6, paddingVertical: 7 }}>
              <View style={styles.row}>
                <Text style={{ flex: 1, color: c.text }}>{row.name}</Text>
                <Text style={{ color: c.text, fontWeight: '600' }}>{formatGHS(row.amount)}</Text>
              </View>
              <View style={{ backgroundColor: c.userBubble, borderRadius: 4, overflow: 'hidden' }}>
                <View style={{ height: 7, borderRadius: 4, width: `${Math.max(0, Math.min(100, fraction * 100))}%`,
                  backgroundColor: fraction > 1 ? '#dd7951' : c.accent }} />
              </View>
              {active && <Text style={{ color: c.muted, fontSize: 13 }}>{detail}</Text>}
            </TouchableOpacity>;
          })}
        </>}
      <View style={styles.row}>
        <TouchableOpacity style={styles.button} accessibilityRole="button" accessibilityState={{ expanded }}
          onPress={() => { if (expanded) setMode('Spending'); setExpanded(!expanded); setSelected(null); }}>
          <Text style={{ color: c.accent, fontWeight: '600', flexShrink: 1 }}>{expanded ? 'Show less' : 'View breakdown'}</Text>
          {expanded ? <ChevronUp size={16} color={c.accent}/> : <ChevronDown size={16} color={c.accent}/>}
        </TouchableOpacity>
        <TouchableOpacity style={[styles.button, { backgroundColor: c.userBubble, borderRadius: 22 }]}
          accessibilityRole="button" onPress={() => onPrompt(chart?.total ?
            `I spent ${formatGHS(chart.total)} this week. ${hint} How could I save money?` :
            'How could I save more based on my recent spending?')}>
          <Text style={{ color: c.accent, fontWeight: '600', flexShrink: 1 }}>Help me save</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: '100%', maxWidth: 480, alignSelf: 'center', gap: 8, padding: 14, borderWidth: 1, borderRadius: 22, marginTop: 16 },
  tabs: { flexDirection: 'row', padding: 3, borderRadius: 22, marginBottom: 5 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 38, borderRadius: 20 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  button: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', paddingHorizontal: 4 },
  heading: { fontSize: 14, fontWeight: '600' },
  amount: { fontSize: 26, fontWeight: '600', letterSpacing: -0.8 },
});
