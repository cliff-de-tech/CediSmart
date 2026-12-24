import { CategoryIcon } from '../../components/shared/CategoryIcon';
import { categoryTint } from '../../utils/categoryPresentation';
import { adjacentMonth, monthlyTakeaway, reportNumber, topExpenseCategories, type ReportCategory, type ReportSummary } from '../../utils/reportPresentation';
import { useAccessibilityPreferences } from '../../providers/AccessibilityPreferences';
import { usePrivacy } from '../../stores/privacyStore';
import React, { useState, useMemo, useCallback } from 'react';
import { GlassSurface } from '../../components/glass/GlassSurface';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useGlassTabBarMetrics } from '../../components/glass/useGlassTabBarMetrics';
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator, Alert, RefreshControl, useWindowDimensions } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { LineChart } from "react-native-gifted-charts";
import { ChevronLeft, ChevronRight, PieChart as PieIcon, TrendingUp, FileText } from 'lucide-react-native';
import { useThemeStore } from '../../stores/themeStore';
import { useAuthStore } from '../../stores/authStore';
import { profileGet } from '../../api/client';
import { FinancialDataNotice } from '../../components/shared/FinancialDataNotice';
import { financialDataState, hasFinancialSnapshot } from '../../utils/financialData';
import { loadMonthlyStatement } from '../../services/monthlyStatement';
import { CoinBackground } from '../../components/shared/CoinBackground';
import { generateAndSharePdfStatement } from '../../utils/statementGenerator';
import * as Haptics from 'expo-haptics';

const ReportsScreen = () => {
  const { width: screenWidth, fontScale } = useWindowDimensions();
  const { reduceMotion } = useAccessibilityPreferences();
  const { clearance: tabBarClearance } = useGlassTabBarMetrics();
  const theme = useThemeStore((state) => state.theme);
  const isDark = theme === 'dark';
  const { hidden: hideBalances, formatGHS } = usePrivacy();
  const user = useAuthStore((state) => state.user);
  const [currentDate, setCurrentDate] = useState(() => adjacentMonth(new Date(), 0));
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth() + 1;

  // 1. Fetch Monthly Summary (KPIs)
  const { data: summary, isLoading: isSummaryLoading, isError: summaryError, isFetching: summaryFetching, dataUpdatedAt: summaryUpdatedAt, refetch: refetchSummary } = useQuery({
    queryKey: ['reports', user?.id, 'monthly', year, month],
    enabled: !!user?.id,
    queryFn: async () => {
      const response = await profileGet(user?.id, `/reports/monthly?year=${year}&month=${month}`);
      return response.data;
    }
  });

  // 2. Fetch Category Breakdown
  const { data: categoryData, isLoading: isCategoryLoading, isError: categoryError, isFetching: categoryFetching, dataUpdatedAt: categoryUpdatedAt, refetch: refetchCategory } = useQuery({
    queryKey: ['reports', user?.id, 'categories', year, month],
    enabled: !!user?.id,
    queryFn: async () => {
      // We'll use the whole month for the breakdown
      const start = `${year}-${month.toString().padStart(2, '0')}-01`;
      const end = `${year}-${String(month).padStart(2, '0')}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;
      const response = await profileGet(user?.id, `/reports/categories?start_date=${start}&end_date=${end}&transaction_type=expense`);
      return response.data;
    }
  });

  // 3. Fetch 6-Month Trend
  const { data: trendData, isLoading: isTrendLoading, isError: trendError, isFetching: trendFetching, dataUpdatedAt: trendUpdatedAt, refetch: refetchTrend } = useQuery({
    queryKey: ['reports', user?.id, 'trends', year, month],
    enabled: !!user?.id,
    queryFn: async () => {
      const response = await profileGet(user?.id, `/reports/trends?months=6&end_year=${year}&end_month=${month}`);
      return response.data;
    }
  });

  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        refetchSummary(),
        refetchCategory(),
        refetchTrend(),
      ]);
    } catch (e) {
      console.error('Failed to manually refresh reports data:', e);
    } finally {
      setRefreshing(false);
    }
  }, [refetchSummary, refetchCategory, refetchTrend]);

  const changeMonth = (offset: number) => {
    setCurrentDate(date => adjacentMonth(date, offset));
  };

  const monthName = currentDate.toLocaleString('default', { month: 'long' });

  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);

  const handleDownloadPdfStatement = async () => {
    setIsDownloadingPdf(true);
    try {
      if (!user?.id) throw new Error('No active profile');
      const statement = await loadMonthlyStatement(user.id, year, month);
      if (useAuthStore.getState().user?.id !== user.id) throw new Error('Account changed');
      await generateAndSharePdfStatement(statement, () => useAuthStore.getState().user?.id === user.id);

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (e) {
      console.error('Error generating PDF statement:', e);
      Alert.alert('Statement unavailable', 'Could not load a complete statement. Please retry while online.');
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  const summaryState = financialDataState(summary, isSummaryLoading, summaryError, summaryUpdatedAt);
  const categoryState = financialDataState(categoryData, isCategoryLoading, categoryError, categoryUpdatedAt);
  const trendState = financialDataState(trendData, isTrendLoading, trendError, trendUpdatedAt);
  const categories = useMemo(() => topExpenseCategories(categoryData?.categories as ReportCategory[] | undefined), [categoryData]);
  const [showAllCategories, setShowAllCategories] = useState(false);
  const visibleCategories = showAllCategories ? categories : categories.slice(0, 5);
  const selectedMonth = `${monthName} ${year}`;
  const takeaway = hasFinancialSnapshot(summaryState)
    ? monthlyTakeaway(summary as ReportSummary | undefined, selectedMonth, formatGHS, hideBalances) : undefined;
  const ink = isDark ? '#eef9f0' : '#142e25';
  const muted = isDark ? '#bdcfc5' : '#425c4c';
  const accent = isDark ? '#a4f3b9' : '#086143';
  const compact = screenWidth < 360 || fontScale >= 1.3;
  const chartPlotWidth = Math.max(140, screenWidth - 48 - 40 - 42);
  const trendMonths = useMemo<{ value:number;label:string;year:number;month:number }[]>(() => (Array.isArray(trendData?.months) ? trendData.months as {year:number;month:number;expense:string}[] : [])
    .flatMap((m: {year: number; month: number; expense: string}) => {
      const value = reportNumber(m.expense);
      if (value === undefined || value < 0 || !Number.isInteger(m.month) || m.month < 1 || m.month > 12) return [];
      return [{ value, label: new Date(m.year, m.month - 1, 1).toLocaleString('default', { month: 'short' }), year: m.year, month: m.month }];
    }), [trendData]);
  const chartSpacing = Math.floor((chartPlotWidth - 36) / Math.max(1, trendMonths.length - 1));
  const canShowChart = !hideBalances && !compact && trendMonths.length > 1 && chartSpacing >= 26;
  const money = (value: unknown) => reportNumber(value) === undefined ? '—' : formatGHS(value as string);
  const net = reportNumber(summary?.net);

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className={`flex-1 ${isDark ? 'bg-dark-background' : 'bg-background'}`}>
      <CoinBackground />
      <ScrollView className="flex-1" contentContainerStyle={{ padding: 24, paddingBottom: tabBarClearance + 24, gap: 16 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={accent} colors={['#0A6E4A']} />}>
        <Text accessibilityRole="header" style={{fontSize:30,fontWeight:'800',color:ink}}>Reports</Text>
        <GlassSurface radius={22} style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:4}}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Previous month" onPress={() => { setShowAllCategories(false); changeMonth(-1); }}
            style={{ minWidth:48,minHeight:48,alignItems:'center',justifyContent:'center' }}>
            <ChevronLeft size={23} color={ink} />
          </TouchableOpacity>
          <Text accessibilityLiveRegion="polite" style={{flex:1,textAlign:'center',fontSize:16,fontWeight:'700',color:ink}}>{selectedMonth}</Text>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Next month" onPress={() => { setShowAllCategories(false); changeMonth(1); }}
            style={{ minWidth:48,minHeight:48,alignItems:'center',justifyContent:'center' }}>
            <ChevronRight size={23} color={ink} />
          </TouchableOpacity>
        </GlassSurface>

        <GlassSurface radius={26} elevated>
          <View style={{padding:18,gap:12}}>
            <Text accessibilityRole="header" style={{fontSize:18,fontWeight:'800',color:accent}}>Monthly takeaway</Text>
            <FinancialDataNotice state={summaryState} label="monthly summary" dark={isDark} retrying={summaryFetching} onRetry={() => void refetchSummary()} />
            {takeaway && <Text style={{fontSize:16,lineHeight:24,color:ink}}>{takeaway}</Text>}
            {hasFinancialSnapshot(summaryState) && <>
              <View style={{flexDirection:compact?'column':'row',gap:12}}>
                <View style={{flex:1,minWidth:0,borderRadius:16,padding:13,backgroundColor:isDark?'#1d372b':'#e8f4ec'}}>
                  <Text style={{fontSize:13,color:muted}}>Recorded income</Text>
                  <Text style={{fontSize:19,fontWeight:'800',color:accent,marginTop:4}}>{money(summary?.total_income)}</Text>
                </View>
                <View style={{flex:1,minWidth:0,borderRadius:16,padding:13,backgroundColor:isDark?'#352923':'#f9eae2'}}>
                  <Text style={{fontSize:13,color:isDark?'#e6c9b8':'#684333'}}>Recorded spending</Text>
                  <Text style={{fontSize:19,fontWeight:'800',color:isDark?'#ffb9a0':'#903b24',marginTop:4}}>{money(summary?.total_expense)}</Text>
                </View>
              </View>
              <View style={{borderTopWidth:1,borderTopColor:isDark?'#355345':'#d8e8df',paddingTop:12,gap:4}}>
                <Text style={{fontSize:14,fontWeight:'700',color:muted}}>Income minus spending</Text>
                <Text style={{fontSize:22,fontWeight:'800',color:!hideBalances && net !== undefined && net < 0 ? (isDark?'#ffb9a0':'#903b24') : ink}}>{money(summary?.net)}</Text>
                <Text style={{fontSize:13,lineHeight:19,color:muted}}>Based on recorded transactions, not your bank balance or actual savings.</Text>
              </View>
            </>}
          </View>
        </GlassSurface>

        <GlassSurface radius={26} elevated>
          <View style={{padding:18,gap:14}}>
            <View style={{flexDirection:'row',alignItems:'center',gap:10}}>
              <PieIcon size={22} color={accent} />
              <Text accessibilityRole="header" style={{fontSize:18,fontWeight:'800',color:ink,flex:1}}>Where your money went</Text>
            </View>
            <FinancialDataNotice state={categoryState} label="expense categories" dark={isDark} retrying={categoryFetching} onRetry={() => void refetchCategory()} />
            {hasFinancialSnapshot(categoryState) && (categories.length === 0 ? (
              <Text style={{color:muted,fontSize:15,lineHeight:22}}>No spending recorded for {selectedMonth}. Add an expense on Home to see the breakdown.</Text>
            ) : <>
              {visibleCategories.map(cat => {
                const percent = reportNumber(cat.percentage);
                return <View key={cat.id} style={{gap:8}}>
                  <View style={{flexDirection:'row',alignItems:'center',gap:10}}>
                    <View style={{height:44,width:44,borderRadius:15,backgroundColor:categoryTint(cat.color,isDark),alignItems:'center',justifyContent:'center'}}>
                      <CategoryIcon name={cat.name} icon={cat.icon} dark={isDark} />
                    </View>
                    <View style={{flex:1,minWidth:0,gap:3}}>
                      <Text style={{fontSize:15,fontWeight:'700',color:ink}}>{cat.name}</Text>
                      <Text style={{fontSize:14,color:muted}}>{formatGHS(cat.amount)}{!hideBalances && percent !== undefined ? ` · ${Math.round(percent)}% of spending` : ''}</Text>
                    </View>
                  </View>
                  {!hideBalances && percent !== undefined && <View importantForAccessibility="no" style={{height:6,borderRadius:6,overflow:'hidden',backgroundColor:isDark?'#365249':'#dbece3'}}>
                    <View style={{height:'100%',width:`${Math.min(100,Math.max(0,percent))}%`,borderRadius:6,backgroundColor:accent}}/>
                  </View>}
                </View>;
              })}
              {categories.length > 5 && <TouchableOpacity accessibilityRole="button" accessibilityState={{expanded:showAllCategories}} onPress={() => setShowAllCategories(v=>!v)}
                style={{minHeight:44,justifyContent:'center',alignItems:'center'}}>
                <Text style={{color:accent,fontSize:15,fontWeight:'700'}}>{showAllCategories ? 'Show top five' : `Show all ${categories.length} categories`}</Text>
              </TouchableOpacity>}
            </>)}
          </View>
        </GlassSurface>

        <GlassSurface radius={26} elevated>
          <View style={{padding:18,gap:12}}>
            <View style={{flexDirection:'row',alignItems:'center',gap:10}}>
              <TrendingUp size={22} color={accent} />
              <Text accessibilityRole="header" style={{fontSize:18,fontWeight:'800',color:ink,flex:1}}>Spending over six months</Text>
            </View>
            <FinancialDataNotice state={trendState} label="spending trend" dark={isDark} retrying={trendFetching} onRetry={() => void refetchTrend()} />
            {hasFinancialSnapshot(trendState) && (trendMonths.length === 0 ? <Text style={{color:muted,fontSize:14}}>Waiting for spending history.</Text> : <>
              {canShowChart && <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{overflow:'hidden',width:'100%'}}>
                <LineChart data={trendMonths.map(({value,label})=>({value,label}))} width={chartPlotWidth} spacing={chartSpacing}
                  initialSpacing={18} endSpacing={18} thickness={3} color={accent} dataPointsColor={accent} dataPointsRadius={3}
                  noOfSections={3} yAxisThickness={0} xAxisThickness={0} yAxisLabelWidth={38} rulesLength={chartPlotWidth}
                  rulesColor={isDark?'#355345':'#d8e8df'} isAnimated={!reduceMotion}
                  xAxisLabelTextStyle={{color:muted,fontSize:11,width:35,textAlign:'center'}} yAxisTextStyle={{color:muted,fontSize:11}} />
              </View>}
              {trendMonths.map(m => <View key={`${m.year}-${m.month}`} style={{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between',gap:6}}>
                <Text style={{color:muted,fontSize:14}}>{m.label} {m.year}</Text>
                <Text style={{color:ink,fontSize:14,fontWeight:'700'}}>{formatGHS(m.value)}</Text>
              </View>)}
            </>)}
          </View>
        </GlassSurface>

        <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Export ${selectedMonth} PDF statement`}
          accessibilityState={{disabled:isDownloadingPdf || summaryState !== 'ready',busy:isDownloadingPdf}}
          disabled={isDownloadingPdf || summaryState !== 'ready'} onPress={handleDownloadPdfStatement}
          style={{minHeight:52,borderRadius:18,borderWidth:1,borderColor:isDark?'#496456':'#bcd9c7',padding:14,flexDirection:'row',alignItems:'center',justifyContent:'center',gap:8,opacity:summaryState==='ready'?1:0.6}}>
          {isDownloadingPdf ? <ActivityIndicator size="small" color={accent}/> : <FileText size={20} color={accent}/>}
          <Text style={{color:accent,fontSize:15,fontWeight:'700',flexShrink:1}}>{isDownloadingPdf ? 'Preparing statement…' : 'Export monthly PDF statement'}</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
};

export default ReportsScreen;
