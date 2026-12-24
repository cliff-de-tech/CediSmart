import { CategoryIcon } from '../../components/shared/CategoryIcon';
import { categoryTint } from '../../utils/categoryPresentation';
import { plannedDailyAllowance } from '../../utils/budgetPresentation';
import { amountError } from '../../utils/transactionForm';
import { usePrivacy } from '../../stores/privacyStore';
import React, { useState, useRef, useMemo, useCallback, useEffect } from 'react';
import { GlassSheetBackground } from '../../components/glass/GlassSheetBackground';
import { GlassButton } from '../../components/glass/GlassButton';
import { GlassSurface } from '../../components/glass/GlassSurface';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useGlassTabBarMetrics } from '../../components/glass/useGlassTabBarMetrics';
import { View, Text, TouchableOpacity, FlatList, ActivityIndicator, Alert, TextInput, RefreshControl, StyleSheet, Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { BottomSheetBackdrop, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import BottomSheet from '../../components/shared/AppBottomSheet';
import { PieChart, Plus, ChevronDown, Trash2, Headphones } from 'lucide-react-native';
import { useThemeStore } from '../../stores/themeStore';
import apiClient, { profileGet, profileDelete, profilePost } from '../../api/client';
import { FinancialDataNotice } from '../../components/shared/FinancialDataNotice';
import { financialDataState, hasFinancialSnapshot } from '../../utils/financialData';
import CategoryPicker from '../../components/shared/CategoryPicker';
import { CoinBackground } from '../../components/shared/CoinBackground';
import { SupportModal } from '../../components/shared/SupportModal';
import { TopBarSupportTooltip } from '../../components/shared/TopBarSupportTooltip';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuthStore } from '../../stores/authStore';

interface Budget {
  id: string;
  budgeted_amount: string;
  spent_amount: string;
  remaining_amount: string;
  percentage_used: number;
  alert_at_percent: number;
  is_over_budget: boolean;
  category: {
    id: string;
    name: string;
    icon: string | null;
    color: string | null;
  };
  period: {
    year: number;
    month: number;
  };
}

const BudgetsScreen = () => {
  const { clearance: tabBarClearance } = useGlassTabBarMetrics();
  const theme = useThemeStore((state) => state.theme);
  const isDark = theme === 'dark';
  const { hidden: hideBalances, formatGHS } = usePrivacy();
  const queryClient = useQueryClient();
  const bottomSheetRef = useRef<BottomSheet>(null);
  const categoryPickerRef = useRef<BottomSheet>(null);
  const user = useAuthStore((state) => state.user);

  // Form State
  const [categoryId, setCategoryId] = useState('');
  const [categoryName, setCategoryName] = useState('Select Category');
  const [amount, setAmount] = useState('');
  const [alertAt, setAlertAt] = useState('80');
  const [defaultThreshold, setDefaultThreshold] = useState(80);
  const [isSupportModalVisible, setIsSupportModalVisible] = useState(false);
  const [startFreshSupport, setStartFreshSupport] = useState(false);

  // Read the default each time Budgets regains focus, not just on mount.
  // A draft in progress is not overwritten by a Settings preference change.
  useFocusEffect(useCallback(() => {
    let current = true;
    setDefaultThreshold(80);
    if (user?.id) void AsyncStorage.getItem(`budget_alert_threshold_${user.id}`).then(val => {
      const percent = Math.round(Number(val || '0.8') * 100);
      if (current && Number.isFinite(percent) && percent >= 50 && percent <= 100) setDefaultThreshold(percent);
    }).catch(() => {});
    return () => { current = false; };
  }, [user?.id]));

  // 1. Fetch current month's budgets
  const { data: budgets, isLoading, isError, isFetching, dataUpdatedAt, refetch } = useQuery<Budget[]>({
    queryKey: ['budgets', user?.id],
    queryFn: async () => {
      const response = await profileGet(user?.id, '/budgets/');
      return response.data;
    },
    enabled: !!user?.id
  });

  useFocusEffect(useCallback(() => { if (user?.id) void refetch(); }, [user?.id, refetch]));
  const budgetsState = financialDataState(budgets, isLoading, isError, dataUpdatedAt);
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refetch();
    } catch (e) {
      console.error('Failed to manually refresh budgets:', e);
    } finally {
      setRefreshing(false);
    }
  }, [refetch]);

  const allowance = useMemo(() => plannedDailyAllowance(budgets), [budgets]);
  const totalPercent = allowance ? allowance.spent / allowance.budgeted * 100 : 0;

  const upsertMutation = useMutation({
    mutationFn: (newBudget: any) => profilePost(user?.id, '/budgets/', newBudget),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['budgets'] });
      Alert.alert('Success', 'Budget set successfully!');
      bottomSheetRef.current?.close();
      // Reset form
      setCategoryId('');
      setCategoryName('Select Category');
      setAmount('');
    },
    onError: (error: any) => {
      Alert.alert('Error', error.response?.data?.error?.message || 'Failed to set budget');
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (budgetId: string) => profileDelete(user?.id, `/budgets/${budgetId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['budgets'] });
    }
  });

  const handleSave = () => {
    if (!categoryId || amountError(amount)) {
      Alert.alert('Check budget', 'Select a category and enter a valid positive budget amount.');
      return;
    }
    if (!/^\d{1,3}$/.test(alertAt) || Number(alertAt) < 1 || Number(alertAt) > 100) {
      Alert.alert('Check alert percentage', 'Enter a whole number from 1 to 100.');
      return;
    }
    upsertMutation.mutate({
      category_id: categoryId,
      amount: parseFloat(amount),
      alert_at_percent: Number(alertAt)
    });
  };

  const getProgressColor = (percent: number, alertAtPercent: number = 80) => {
    if (percent >= 100) return '#DC2626'; // Red
    if (percent >= alertAtPercent) return '#F5A623';  // Orange
    return '#16A34A'; // Green
  };

  const renderBackdrop = useCallback(
    (props: any) => (
      <BottomSheetBackdrop {...props} disappearsOnIndex={-1} appearsOnIndex={0} opacity={0.5} />
    ),
    []
  );

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className={`flex-1 ${isDark ? 'bg-dark-background' : 'bg-background'}`}>
      <CoinBackground />
      <View className="flex-1 px-6 pt-5">
        <View className="flex-row justify-between items-start mb-4">
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text className={`text-3xl font-bold ${isDark ? 'text-dark-charcoal' : 'text-charcoal'} mb-2`}>My Budgets</Text>
            <Text className={`${isDark ? 'text-gray-400' : 'text-gray-500'}`}>Control your monthly spending</Text>
          </View>
          <TouchableOpacity
            activeOpacity={0.78}
            accessibilityRole="button"
            accessibilityLabel="Budget Support"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={{ marginLeft: 12 }}
            onPress={() => {
              if (Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => {});
              setStartFreshSupport(false);
              setIsSupportModalVisible(true);
            }}
          >
            <GlassSurface
              radius={999}
              interactive
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                paddingHorizontal: 12,
                paddingVertical: 7,
                gap: 6,
              }}
            >
              <Headphones size={15} color={isDark ? '#4ade80' : '#0d631b'} strokeWidth={2.2} />
              <Text
                maxFontSizeMultiplier={1.3}
                className={`font-headline font-bold text-xs ${isDark ? 'text-[#4ade80]' : 'text-[#0d631b]'}`}
              >
                Support
              </Text>
            </GlassSurface>
          </TouchableOpacity>
        </View>

        <FinancialDataNotice state={budgetsState} label="monthly budgets" dark={isDark} retrying={isFetching} onRetry={() => void refetch()} />

        {!hasFinancialSnapshot(budgetsState) ? null : (
          <FlatList
            refreshControl={
              <RefreshControl 
                refreshing={refreshing} 
                onRefresh={onRefresh} 
                tintColor={isDark ? '#FFFFFF' : '#0A6E4A'}
                colors={['#0A6E4A']}
              />
            }
            ListHeaderComponent={allowance ? (
              <GlassSurface tint="emerald" elevated radius={28} style={{ marginBottom: 18 }}>
                <View style={{ padding: 20, gap: 10 }}>
                  <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '700', color: isDark ? '#f1faf5' : '#163c2b' }}>Monthly budget</Text>
                  <Text style={{ fontSize: 23, fontWeight: '800', color: isDark ? '#f1faf5' : '#163c2b' }}>{formatGHS(allowance.remaining)} remaining</Text>
                  <Text style={{ fontSize: 14, color: isDark ? '#c6ddd0' : '#3b5d49' }}>{formatGHS(allowance.spent)} spent of {formatGHS(allowance.budgeted)}</Text>
                  {!hideBalances && <View accessible accessibilityRole="progressbar" accessibilityLabel="Monthly budget used"
                    accessibilityValue={{ min: 0, max: 100, now: Math.min(100, Math.round(totalPercent)), text: `${Math.round(totalPercent)}% used` }}
                    style={{ height: 9, borderRadius: 8, overflow: 'hidden', backgroundColor: isDark ? '#365249' : '#d4e8da' }}>
                    <View style={{ height: '100%', width: `${Math.min(100, Math.max(0, totalPercent))}%`, backgroundColor: getProgressColor(totalPercent, defaultThreshold) }} />
                  </View>}
                  {!hideBalances && <Text style={{ fontSize: 13, fontWeight: '600', color: isDark ? '#c6ddd0' : '#3b5d49' }}>{Math.round(totalPercent)}% used</Text>}
                  {budgetsState === 'ready' && <View style={{borderTopWidth:1,borderTopColor:isDark?'#426253':'#bcd9c7',paddingTop:12,gap:4}}>
                    <Text style={{fontSize:14,fontWeight:'700',color:isDark?'#a4f3b9':'#086143'}}>Planned daily allowance</Text>
                    <Text style={{fontSize:20,fontWeight:'800',color:isDark?'#f1faf5':'#163c2b'}}>{formatGHS(allowance.perDay)} per day</Text>
                    <Text style={{fontSize:13,color:isDark?'#c6ddd0':'#3b5d49'}}>Based on remaining budgets over {allowance.daysLeft} {allowance.daysLeft === 1 ? 'day' : 'days'}, not your available cash balance.</Text>
                  </View>}
                </View>
              </GlassSurface>
            ) : undefined}
            data={budgets}
            keyExtractor={(item) => item.id}
            showsVerticalScrollIndicator={false}
            renderItem={({ item }) => (
              <View
                style={[
                  styles.budgetCard,
                  {
                    backgroundColor: isDark ? 'rgba(20, 30, 24, 0.90)' : 'rgba(255, 255, 255, 0.96)',
                    borderColor: isDark ? 'rgba(164, 243, 185, 0.16)' : 'rgba(0, 0, 0, 0.08)',
                  },
                ]}
              >
                <View className="p-5">
                  <View className="flex-row justify-between items-start mb-4">
                    <View className="flex-row items-center flex-1">
                      <View 
                        className="w-10 h-10 rounded-full items-center justify-center mr-3"
                        style={{ backgroundColor: categoryTint(item.category.color, isDark) }}
                      >
                        <CategoryIcon name={item.category.name} icon={item.category.icon} dark={isDark} />
                      </View>
                      <View className="flex-1">
                        <Text className={`font-bold ${isDark ? 'text-dark-charcoal' : 'text-charcoal'} text-base`}>{item.category.name}</Text>
                        <Text className={`${isDark ? 'text-gray-400' : 'text-gray-500'} text-xs`}>
                          {item.is_over_budget ? `${formatGHS(Math.max(0, Number(item.spent_amount) - Number(item.budgeted_amount)))} over limit` : `${formatGHS(item.remaining_amount)} remaining`}
                        </Text>
                      </View>
                    </View>
                    <TouchableOpacity
                      accessibilityRole="button" accessibilityLabel={`Remove ${item.category.name} budget`}
                      style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}
                      onPress={() => {
                        Alert.alert(
                          'Remove Budget?',
                          `Are you sure you want to remove your monthly budget for ${item.category.name}?`,
                          [
                            { text: 'Cancel', style: 'cancel' },
                            { text: 'Remove', style: 'destructive', onPress: () => deleteMutation.mutate(item.id) },
                          ]
                        );
                      }}
                      className="p-2"
                    >
                      <Trash2 size={16} color="#DC2626" />
                    </TouchableOpacity>
                  </View>

                  <View className="flex-row justify-between items-center mb-2">
                    <Text className={`${isDark ? 'text-dark-charcoal' : 'text-charcoal'} font-bold text-sm`}>
                      {formatGHS(item.spent_amount)} <Text className={`${isDark ? 'text-gray-400' : 'text-gray-500'} font-normal`}>of {formatGHS(item.budgeted_amount)}</Text>
                    </Text>
                    {!hideBalances && <Text className="font-bold text-sm" style={{ color: isDark ? '#f1faf5' : '#163c2b' }}>
                      {Math.round(item.percentage_used)}% used
                    </Text>}
                  </View>

                  {!hideBalances && <View accessible accessibilityRole="progressbar" accessibilityLabel={`${item.category.name} budget used`} accessibilityValue={{ min: 0, max: 100, now: Math.min(100, Math.max(0, Math.round(item.percentage_used))), text: `${Math.round(item.percentage_used)}% used` }} className={`h-2 w-full ${isDark ? 'bg-white/10' : 'bg-black/10'} rounded-full overflow-hidden`}>
                    <View 
                      className="h-full rounded-full" 
                      style={{ 
                        width: `${Math.max(0, Math.min(100, item.percentage_used))}%`,
                        backgroundColor: getProgressColor(item.percentage_used, item.alert_at_percent)
                      }} 
                    />
                  </View>}
                </View>
              </View>
            )}
            ListEmptyComponent={
              <GlassSurface radius={26} style={{ marginTop: 12 }}>
                <View className="items-center justify-center py-12 px-6">
                  <PieChart size={48} color={theme === 'dark' ? '#4ade80' : '#0d631b'} className="mb-4" />
                  <Text className={`${isDark ? 'text-gray-300' : 'text-gray-600'} text-center`}>No budgets set for this month.{"\n"}Set a limit to guide your spending.</Text>
                </View>
              </GlassSurface>
            }
            contentContainerStyle={{ paddingBottom: tabBarClearance + 80 }}
          />
        )}
      </View>

      {/* FAB */}
      <GlassButton
        accessibilityLabel="Create budget"
        onPress={() => {
          if (!categoryId && !amount) setAlertAt(String(defaultThreshold));
          bottomSheetRef.current?.snapToIndex(0);
        }}
        size={60} elevated
        style={{ position: 'absolute', bottom: tabBarClearance, right: 24, zIndex: 50 }}
      >
        <Plus color={isDark ? '#a4f3b9' : '#0d631b'} size={30} />
      </GlassButton>

      {/* Add Budget Sheet */}
      <BottomSheet
        ref={bottomSheetRef}
        index={-1}
        snapPoints={['82%', '100%']}
        backdropComponent={renderBackdrop}
        enablePanDownToClose
        backgroundComponent={GlassSheetBackground}
      >
        <BottomSheetScrollView contentContainerStyle={{ paddingBottom: tabBarClearance + 40 }}>
          <View className="px-6 py-4">
            <View className="flex-row justify-between items-center mb-8">
              <Text className={`text-2xl font-bold ${isDark ? 'text-dark-charcoal' : 'text-charcoal'}`}>Set Budget</Text>
              <TouchableOpacity onPress={() => bottomSheetRef.current?.close()}>
                <Text className={`${isDark ? 'text-[#4ade80]' : 'text-primary'} font-bold`}>Close</Text>
              </TouchableOpacity>
            </View>

            <View className="space-y-6">
              {/* Category Picker Trigger */}
              <View>
                <Text className={`text-sm font-semibold ${isDark ? 'text-dark-charcoal' : 'text-charcoal'} mb-2 ml-1`}>Spending Category</Text>
                <View
                  style={[
                    styles.inputContainer,
                    {
                      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.04)',
                      borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)',
                    },
                  ]}
                >
                  <TouchableOpacity 
                    onPress={() => categoryPickerRef.current?.snapToIndex(0)}
                    className="flex-row items-center justify-between p-5"
                  >
                    <Text className={`text-lg ${categoryName === 'Select Category' ? (isDark ? 'text-gray-400' : 'text-gray-500') : (isDark ? 'text-dark-charcoal' : 'text-charcoal')}`}>
                      {categoryName}
                    </Text>
                    <ChevronDown color={theme === 'dark' ? '#9ca3af' : '#6b7280'} size={20} />
                  </TouchableOpacity>
                </View>
              </View>

              {/* Amount Input */}
              <View className="mt-4">
                <Text className={`text-sm font-semibold ${isDark ? 'text-dark-charcoal' : 'text-charcoal'} mb-2 ml-1`}>Monthly Limit (₵)</Text>
                <View
                  style={[
                    styles.inputContainer,
                    {
                      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.04)',
                      borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)',
                    },
                  ]}
                >
                  <View className="flex-row items-center p-5">
                    <Text className={`text-xl font-bold ${isDark ? 'text-[#4ade80]' : 'text-primary'} mr-2`}>₵</Text>
                    <TextInput
                      className={`flex-1 text-xl font-bold ${isDark ? 'text-dark-charcoal' : 'text-charcoal'}`}
                      keyboardType="decimal-pad"
                      placeholder="0.00"
                      placeholderTextColor={theme === 'dark' ? '#6b7280' : '#9ca3af'}
                      secureTextEntry={hideBalances} value={amount}
                      onChangeText={setAmount}
                    />
                  </View>
                </View>
              </View>

              {/* Alert Threshold */}
              <View className="mt-4">
                <Text className={`text-sm font-semibold ${isDark ? 'text-dark-charcoal' : 'text-charcoal'} mb-2 ml-1`}>Alert me at (%)</Text>
                <View className="flex-row">
                  {['50', '80', '90', '100'].map((val) => (
                    <TouchableOpacity
                      key={val}
                      onPress={() => setAlertAt(val)}
                      className={`flex-1 py-3 mx-1 items-center rounded-xl border ${alertAt === val ? 'bg-primary border-primary' : isDark ? 'bg-black/25 border-white/10' : 'bg-white/60 border-black/10'}`}
                    >
                      <Text className={`font-bold ${alertAt === val ? 'text-white' : isDark ? 'text-gray-300' : 'text-gray-600'}`}>{val}%</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>

            <View className="mt-10">
              <TouchableOpacity
                onPress={handleSave}
                disabled={upsertMutation.isPending}
                className={`w-full py-5 rounded-2xl items-center justify-center shadow-lg ${
                  upsertMutation.isPending ? 'bg-gray-300' : 'bg-primary shadow-primary/30'
                }`}
              >
                <Text className="text-white font-bold text-lg">
                  {upsertMutation.isPending ? 'Saving...' : 'Set Budget'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </BottomSheetScrollView>
      </BottomSheet>

      {/* Category Picker Sub-Sheet */}
      <CategoryPicker 
        bottomSheetRef={categoryPickerRef}
        type="expense"
        onSelect={(id, name) => {
          setCategoryId(id);
          setCategoryName(name);
        }}
      />

      {/* Anchored Top-Bar AI Support Speech Bubble Tooltip */}
      <TopBarSupportTooltip
        userName={user?.full_name}
        screenContext="budgets"
        arrowRightOffset={50}
        topOffset={74}
        onOpenSupport={(opts) => {
          setStartFreshSupport(!!opts?.startNewChat);
          setIsSupportModalVisible(true);
        }}
      />

      {/* AI Support Modal */}
      <SupportModal
        visible={isSupportModalVisible}
        onClose={() => setIsSupportModalVisible(false)}
        phone={user?.phone}
        userName={user?.full_name}
        screenContext="budgets"
        startNewChatOnOpen={startFreshSupport}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  budgetCard: {
    borderRadius: 22,
    borderWidth: 1,
    marginBottom: 14,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
    overflow: 'hidden',
  },
  inputContainer: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
});

export default BudgetsScreen;
