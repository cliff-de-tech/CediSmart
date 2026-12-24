import { CategoryIcon } from '../../components/shared/CategoryIcon';
import { categoryTint } from '../../utils/categoryPresentation';
import { usePrivacy } from '../../stores/privacyStore';
import React, { useState, useRef, useEffect } from 'react';
import { GlassButton } from '../../components/glass/GlassButton';
import { GlassSurface } from '../../components/glass/GlassSurface';
import { SafeAreaView } from 'react-native-safe-area-context';
import { View, Text, TextInput, TouchableOpacity, KeyboardAvoidingView, Platform, ScrollView, Alert, ActivityIndicator, Image, StyleSheet, BackHandler, Keyboard, useWindowDimensions } from 'react-native';
import { useForm, Controller } from 'react-hook-form';
import BottomSheet from '../../components/shared/AppBottomSheet';
import DateTimePicker from '@react-native-community/datetimepicker';
import { ChevronRight, Calendar, ArrowLeft, Wallet, Receipt, CheckCircle, Sparkles, X, Plus } from 'lucide-react-native';
import AccountPicker from '../../components/shared/AccountPicker';
import CategoryPicker from '../../components/shared/CategoryPicker';
import { CoinBackground } from '../../components/shared/CoinBackground';
import { queueFor, useOfflineStore } from '../../stores/offlineStore';
import { activeOwner, syncOwnerQueue } from '../../hooks/useOfflineSync';
import { useThemeStore } from '../../stores/themeStore';
import NetInfo from '@react-native-community/netinfo';
import { currentSessionRevision, profileGet, profilePost } from '../../api/client';
import { amountError, defaultAccount, localDate, validDate } from '../../utils/transactionForm';
import { useSaveFeedbackStore } from '../../stores/saveFeedbackStore';
import { proposalWallet } from '../../services/supportUi';
import uuid from 'react-native-uuid';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../../stores/authStore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';

type TransactionForm = {
  amount: string;
  transaction_type: 'income' | 'expense';
  account_id: string;
  category_id: string;
  description: string;
  transaction_date: string;
};

const toDateString = localDate;

const formatSelectedDateLabel = (dateStr: string) => {
  const todayStr = toDateString(new Date());
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = toDateString(yesterday);

  const parsed = new Date(`${dateStr}T12:00:00`);
  const formatted = isNaN(parsed.getTime())
    ? dateStr
    : parsed.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: parsed.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined });

  if (dateStr === todayStr) return `Today, ${formatted}`;
  if (dateStr === yesterdayStr) return `Yesterday, ${formatted}`;
  return formatted;
};

const AddTransactionScreen = ({ navigation, route }: any) => {
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 350 || fontScale >= 1.3;
  const theme = useThemeStore((state) => state.theme);
  const isDark = theme === 'dark';
  const { hidden: hideBalances, formatGHS } = usePrivacy();
  const accountSheetRef = useRef<BottomSheet>(null);
  const categorySheetRef = useRef<BottomSheet>(null);
  const [accountName, setAccountName] = useState('Select Account');
  const [categoryName, setCategoryName] = useState('Select Category');
  const [categoryColor, setCategoryColor] = useState('#707a6c');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const accountChosen = useRef(false);
  
  const submitLock = useRef(false);
  const submissionId = useRef<string | null>(null);
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => submitLock.current);
    return () => subscription.remove();
  }, []);
  const { addTransaction } = useOfflineStore();
  const queryClient = useQueryClient();

  const proposal = route.params?.proposalClientId ? route.params : undefined;
  const { control, handleSubmit, watch, setValue } = useForm<TransactionForm>({
    defaultValues: {
      amount: proposal?.initialAmount || '',
      transaction_type: proposal?.initialType === 'income' ? 'income' : 'expense',
      account_id: '',
      category_id: '',
      description: proposal?.initialDescription || '',
      transaction_date: validDate(proposal?.initialDate ?? '') ? proposal.initialDate : toDateString(new Date()),
    }
  });

  const transactionType = watch('transaction_type');
  const selectedAccountId = watch('account_id');
  const selectedDateStr = watch('transaction_date');

  const [showAiPaste, setShowAiPaste] = useState(false);
  const [smsText, setSmsText] = useState('');
  const [isParsingSms, setIsParsingSms] = useState(false);
  const [reviewImported, setReviewImported] = useState(false);

  const [showDateOptions, setShowDateOptions] = useState(false);
  const [showNativeDatePicker, setShowNativeDatePicker] = useState(false);
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [receiptImage, setReceiptImage] = useState<string | null>(null);

  useEffect(() => {
    if (route.params?.openAiPaste) {
      setShowAiPaste(true);
    }
  }, [route.params?.openAiPaste]);

  const user = useAuthStore((state) => state.user);

  const { data: accounts } = useQuery<any[]>({
    queryKey: ['accounts', user?.id],
    queryFn: async () => {
      const response = await profileGet(user?.id, '/accounts/');
      return response.data;
    },
    enabled: !!user?.id,
  });

  // Remember the last successfully saved choice; never guess between multiple accounts.
  useEffect(() => {
    if (!user?.id || !accounts || !accounts.length || selectedAccountId || accountChosen.current || route.params?.openAiPaste) return;
    if (proposal) {
      const wallet = proposalWallet(proposal.initialWalletName, accounts);
      if (wallet) {
        setValue('account_id', wallet.id);
        setAccountName(wallet.name);
      }
      return;
    }
    let isMounted = true;
    AsyncStorage.getItem(`last_used_account_id_${user?.id}`).then((lastId) => {
      if (!isMounted) return;
      if (accountChosen.current) return;
      const fallback = defaultAccount(accounts, lastId);
      if (fallback) {
        setValue('account_id', fallback.id);
        setAccountName(fallback.name);
      }
    }).catch(() => {});
    return () => { isMounted = false; };
  }, [accounts, selectedAccountId, setValue, proposal, user?.id, route.params?.openAiPaste]);

  const { data: categories } = useQuery<any[]>({
    queryKey: ['categories', transactionType, user?.id],
    queryFn: async () => {
      const response = await profileGet(user?.id, `/categories/?type=${transactionType}`);
      return response.data;
    },
    enabled: !!transactionType && !!user?.id,
  });

  const selectedCategoryId = watch('category_id');
  useEffect(() => {
    if (!proposal?.initialCategoryName || selectedCategoryId || transactionType !== proposal.initialType) return;
    const matches = categories?.filter(c => c.category_type === transactionType &&
      c.name.toLowerCase() === proposal.initialCategoryName.trim().toLowerCase());
    if (matches?.length === 1) {
      setValue('category_id', matches[0].id);
      setCategoryName(matches[0].name);
      setCategoryColor(matches[0].color || '#707a6c');
    }
  }, [proposal, categories, selectedCategoryId, transactionType, setValue]);

  const handleParseSMS = async () => {
    if (!smsText.trim() || !user?.id) return;
    const revision = currentSessionRevision();
    setIsParsingSms(true);
    Haptics.selectionAsync().catch(() => {});
    
    try {
      const response = await profilePost(user?.id, '/transactions/parse-sms', { sms: smsText });
      const parsed = response.data;
      
      if (parsed && activeOwner(user.id, revision) && (parsed.transaction_type === 'expense' || parsed.transaction_type === 'income')) {
        accountChosen.current = true;
        setValue('account_id', '');
        setAccountName('Select Account');
        setValue('category_id', '');
        setCategoryName('Select Category');
        setCategoryColor('#707a6c');
        setValue('amount', String(parsed.amount));
        setValue('transaction_type', parsed.transaction_type);
        setValue('description', typeof parsed.description === 'string' ? parsed.description : '');
        
        if (parsed.category_id) {
          setValue('category_id', parsed.category_id);
          setCategoryName(parsed.category_name);
          
          const matched = categories?.find((c: any) => c.id === parsed.category_id);
          if (matched) {
            setCategoryColor(matched.color || '#707a6c');
          }
        }
        
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        setSmsText('');
        setShowAiPaste(false);
        setShowErrors(false);
        setReviewImported(true);
      }
    } catch (err: any) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      console.warn('SMS Parsing failed:', err);
      Alert.alert('Parsing Failed', 'Could not parse the SMS. Please check format or input manually.');
    } finally {
      setIsParsingSms(false);
    }
  };

  const handleAddInlineTag = () => {
    const clean = tagInput.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '');
    if (clean && !tags.includes(clean)) {
      setTags([...tags, clean]);
    }
    setTagInput('');
  };

  const handleAttachReceipt = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission Denied', 'Please grant photo library permissions.');
      return;
    }

    Alert.alert(
      'Attach Receipt',
      'Choose source:',
      [
        {
          text: 'Camera',
          onPress: async () => {
            const cam = await ImagePicker.requestCameraPermissionsAsync();
            if (cam.status !== 'granted') {
              Alert.alert('Permission Denied', 'Camera permission required.');
              return;
            }
            const res = await ImagePicker.launchCameraAsync({
              mediaTypes: ['images'],
              quality: 0.8,
            });
            if (!res.canceled && res.assets[0].uri) {
              setReceiptImage(res.assets[0].uri);
            }
          }
        },
        {
          text: 'Photo Library',
          onPress: async () => {
            const res = await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ['images'],
              quality: 0.8,
            });
            if (!res.canceled && res.assets[0].uri) {
              setReceiptImage(res.assets[0].uri);
            }
          }
        },
        { text: 'Cancel', style: 'cancel' }
      ]
    );
  };

  const handleAmountChange = (text: string, onChange: (value: string) => void) => {
    const cleaned = text.replace(/[^0-9.]/g, '');
    if ((cleaned.match(/\./g) || []).length > 1) return;
    onChange(cleaned);
  };

  const onSubmit = async (data: TransactionForm) => {
    const ownerId = user?.id;
    const revision = currentSessionRevision();
    if (submitLock.current || !ownerId || !activeOwner(ownerId, revision)) return;
    setShowErrors(true);
    if (amountError(data.amount) || !data.account_id || !data.category_id ||
        !validDate(data.transaction_date) || (data.description || '').length > 255) return;
    const numericAmount = Number(data.amount);

    submitLock.current = true;
    Keyboard.dismiss();
    setIsSubmitting(true);

    // Also extract any #hashtags from description
    const hashtagMatches = (data.description || '').match(/#([a-zA-Z0-9_-]+)/g) || [];
    const extractedTags = hashtagMatches.map((t) => t.slice(1).toLowerCase());
    const mergedTags = Array.from(new Set([...tags, ...extractedTags]));

    const notesPayload = JSON.stringify({
      tags: mergedTags,
      receipt: receiptImage || undefined
    });

    // One ID per draft. Retain it across uncertain persistence/network retries.
    submissionId.current ??= proposal?.proposalClientId || uuid.v4().toString();
    const payload = {
      ...data,
      amount: numericAmount,
      client_id: submissionId.current!,
      notes: notesPayload,
    };

    try {
      // Queue first, even online. A timeout after the server commits cannot
      // create a duplicate, and a crash cannot erase an unconfirmed draft.
      await addTransaction(ownerId, {
        ...payload, account_name: accountName, category_name: categoryName,
        queued_at: new Date().toISOString(),
      });
      if (!activeOwner(ownerId, revision)) return;
      const netState = await NetInfo.fetch().catch(() => null);
      if (netState?.isConnected && netState.isInternetReachable !== false && activeOwner(ownerId, revision)) {
        // A failure leaves the item in the queue; do not invite a second entry.
        await syncOwnerQueue(ownerId, queryClient, payload.client_id).catch(() => {});
      }
      if (!activeOwner(ownerId, revision)) return;
      const pending = queueFor(useOfflineStore.getState(), ownerId).find(t => t.client_id === payload.client_id);
      // Only remember a choice after durable local save, never on a cancelled draft.
      void AsyncStorage.setItem(`last_used_account_id_${ownerId}`, data.account_id).catch(() => {});
      useSaveFeedbackStore.getState().show({ ownerId, clientId: payload.client_id,
        status: pending ? (pending.syncError ? 'retry' : 'queued') : 'saved', type: data.transaction_type });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      // Return to Home, where the saved entry or offline status can be inspected.
      navigation.navigate('MainTabs', { screen: 'DashboardTab' });
      // Keep submit locked until the saved draft is unmounted.
    } catch {
      if (activeOwner(ownerId, revision)) {
        Alert.alert('Not saved', 'Could not save the transaction securely on this device. Keep this form open and try again.');
      }
      submitLock.current = false;
      setIsSubmitting(false);
    }

  };

  return (
    <SafeAreaView className={`flex-1 ${isDark ? 'bg-dark-background' : 'bg-surface'}`}>
      <CoinBackground />
      {/* Header */}
      <View className="flex-row items-center justify-between px-6 py-4 z-50">
        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0, marginRight: 10 }}>
          <GlassButton accessibilityLabel="Close add transaction" onPress={() => { if (!submitLock.current) navigation.goBack(); }} style={{ marginRight: 10, flexShrink: 0 }}>
            <ArrowLeft size={22} color={isDark ? '#a4f3b9' : '#0d631b'} />
          </GlassButton>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            style={{ flexShrink: 1 }}
            className={`text-xl font-headline font-bold ${isDark ? 'text-dark-on-surface' : 'text-on-surface'} tracking-tight`}
          >
            {transactionType === 'expense' ? 'Add Expense' : 'Add Income'}
          </Text>
        </View>
        {!compact && <GlassSurface variant="clear" radius={16} style={{ paddingHorizontal: 10, paddingVertical: 6, flexShrink: 0 }}>
          <Text className={`text-xs font-bold ${isDark ? 'text-gray-300' : 'text-gray-600'}`}>GHS</Text>
        </GlassSurface>}
      </View>

      <KeyboardAvoidingView 
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        className="flex-1"
      >
        <ScrollView className="flex-1" showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View className="px-6 pt-6 pb-6">
            
            {/* Amount Section */}
            <View className="mb-8 items-center">
              <Text className={`font-label font-semibold text-sm ${isDark ? 'text-gray-300' : 'text-gray-600'} mb-3`}>Amount in Ghana cedis</Text>
              <View style={{flexDirection:'row',alignItems:'baseline',justifyContent:'center',gap:6,width:'100%',maxWidth:360}}>
                <Text className="font-headline font-bold text-2xl text-primary">₵</Text>
                <Controller
                  control={control}
                  name="amount"
                  render={({ field: { onChange, onBlur, value } }) => (
                    <TextInput
                      style={{flex:1,minWidth:0,fontSize:compact?38:54}}
                      className={`text-center font-headline font-extrabold tracking-tighter ${isDark ? 'text-dark-on-surface' : 'text-on-surface'}`}
                      placeholder="0.00"
                      placeholderTextColor={isDark ? '#374151' : '#D1D5DB'}
                      keyboardType="decimal-pad"
                      value={value}
                      secureTextEntry={hideBalances}
                      onChangeText={(text) => handleAmountChange(text, onChange)}
                      onBlur={onBlur}
                      accessibilityLabel="Transaction amount in Ghana cedis"
                      autoFocus={!route.params?.openAiPaste}
                    />
                  )}
                />
              </View>
              <View className="h-1 w-12 bg-primary/20 mt-3 rounded-full" />
              {showErrors && amountError(watch('amount')) && <Text accessibilityRole="alert" className="text-error text-xs mt-2 text-center">{amountError(watch('amount'))}</Text>}
            </View>

            {/* Type Toggle */}
            <View className="mb-8 w-full max-w-[280px] self-center">
              <GlassSurface radius={999} style={{ padding: 6, flexDirection: 'row' }}>
                <TouchableOpacity
                  accessibilityRole="button" accessibilityState={{selected: transactionType === 'expense'}} style={{minHeight:44,justifyContent:'center'}}
                  onPress={() => {
                    if (transactionType === 'expense') return;
                    setValue('transaction_type', 'expense');
                    setValue('category_id', '');
                    setCategoryName('Select Category');
                    setCategoryColor('#707a6c');
                  }}
                  className={`flex-1 py-3 items-center rounded-full ${transactionType === 'expense' ? 'bg-primary shadow-lg' : ''}`}
                >
                  <Text className={`font-headline font-bold text-sm ${transactionType === 'expense' ? 'text-white' : isDark ? 'text-dark-on-surface-variant' : 'text-on-surface-variant'}`}>Expense</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button" accessibilityState={{selected: transactionType === 'income'}} style={{minHeight:44,justifyContent:'center'}}
                  onPress={() => {
                    if (transactionType === 'income') return;
                    setValue('transaction_type', 'income');
                    setValue('category_id', '');
                    setCategoryName('Select Category');
                    setCategoryColor('#707a6c');
                  }}
                  className={`flex-1 py-3 items-center rounded-full ${transactionType === 'income' ? 'bg-primary shadow-lg' : ''}`}
                >
                  <Text className={`font-headline font-bold text-sm ${transactionType === 'income' ? 'text-white' : isDark ? 'text-dark-on-surface-variant' : 'text-on-surface-variant'}`}>Income</Text>
                </TouchableOpacity>
              </GlassSurface>
            </View>

            {/* AI SMS Autofill Toggle */}
            <View className="mb-6">
              <View
                style={[
                  styles.formFieldCard,
                  {
                    backgroundColor: isDark ? 'rgba(20, 30, 24, 0.90)' : 'rgba(255, 255, 255, 0.96)',
                    borderColor: isDark ? 'rgba(164, 243, 185, 0.16)' : 'rgba(0, 0, 0, 0.08)',
                  },
                ]}
              >
                <TouchableOpacity
                  accessibilityRole="button" accessibilityLabel="Import mobile money SMS" accessibilityState={{expanded:showAiPaste}}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setShowAiPaste(!showAiPaste);
                  }}
                  activeOpacity={0.85}
                  style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, width: '100%' }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0, marginRight: 12 }}>
                    <View className={`p-2 rounded-xl ${isDark ? 'bg-primary/20' : 'bg-primary/10'}`} style={{ marginRight: 12 }}>
                      <Sparkles size={18} color="#10b981" />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text className={`font-headline font-bold text-sm ${isDark ? 'text-dark-on-surface' : 'text-on-surface'}`}>
                        Import MoMo SMS Alert
                      </Text>
                      <Text className={`font-body text-xs ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                        Paste an MTN, Telecel, or bank SMS to pre-fill
                      </Text>
                    </View>
                  </View>
                  <ChevronRight
                    size={20}
                    color={isDark ? '#9ca3af' : '#707a6c'}
                    style={{ transform: [{ rotate: showAiPaste ? '90deg' : '0deg' }] } as any}
                  />
                </TouchableOpacity>
              </View>

              {showAiPaste && (
                <View
                  style={[
                    styles.formFieldCard,
                    {
                      marginTop: 12,
                      padding: 16,
                      backgroundColor: isDark ? 'rgba(20, 30, 24, 0.90)' : 'rgba(255, 255, 255, 0.96)',
                      borderColor: isDark ? 'rgba(164, 243, 185, 0.16)' : 'rgba(0, 0, 0, 0.08)',
                    },
                  ]}
                >
                  <TextInput
                    placeholder="Paste your MoMo or bank SMS alert here..."
                    placeholderTextColor={isDark ? '#6b7280' : '#707a6c80'}
                    multiline
                    numberOfLines={3}
                    value={smsText}
                    onChangeText={setSmsText}
                    className={`w-full font-body p-3 rounded-xl ${isDark ? 'bg-black/25 text-dark-on-surface' : 'bg-white/60 text-on-surface'} text-sm min-h-[80px] mb-3`}
                    style={{ textAlignVertical: 'top' }}
                  />
                  <View className="flex-row justify-end space-x-3">
                    <TouchableOpacity
                      onPress={() => {
                        setSmsText('');
                        setShowAiPaste(false);
                      }}
                      className={`px-4 py-2.5 rounded-full ${isDark ? 'bg-white/10' : 'bg-black/10'}`}
                    >
                      <Text className={`font-headline font-bold text-xs ${isDark ? 'text-dark-on-surface' : 'text-on-surface'}`}>
                        Cancel
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={handleParseSMS}
                      disabled={isParsingSms || !smsText.trim()}
                      className={`px-5 py-2.5 rounded-full bg-primary flex-row items-center space-x-2 ${(!smsText.trim() || isParsingSms) ? 'opacity-50' : ''}`}
                    >
                      {isParsingSms ? (
                        <ActivityIndicator size="small" color="#fff" />
                      ) : (
                        <>
                          <Sparkles size={14} color="#fff" />
                          <Text className="text-white font-headline font-bold text-xs">Fill Details</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            </View>

            {reviewImported && <Text accessibilityLiveRegion="polite" className={`text-sm mb-3 ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>SMS details filled. Check the amount, category, date and account before saving.</Text>}
            {/* Core Fields Grid */}
            <View className="space-y-4">
              <View style={{ flexDirection: compact ? 'column' : 'row', gap: 14, marginBottom: 14 }}>
                {/* Category Picker */}
                <View
                  style={[
                    styles.formFieldCard,
                    {
                      flex: 1,
                      minWidth: 0,
                      backgroundColor: isDark ? 'rgba(20, 30, 24, 0.90)' : 'rgba(255, 255, 255, 0.96)',
                      borderColor: isDark ? 'rgba(164, 243, 185, 0.16)' : 'rgba(0, 0, 0, 0.08)',
                    },
                  ]}
                >
                  <TouchableOpacity
                    accessibilityRole="button" accessibilityLabel={`Category: ${categoryName}`}
                    onPress={() => categorySheetRef.current?.snapToIndex(0)}
                    activeOpacity={0.85}
                    style={{ padding: 18 }}
                  >
                    <View 
                      className="w-11 h-11 rounded-2xl items-center justify-center mb-3"
                      style={{ backgroundColor: categoryTint(categoryColor, isDark) }}
                    >
                      <CategoryIcon name={categoryName} dark={isDark} size={22} />
                    </View>
                    <Text className={`font-label font-semibold text-sm ${isDark ? 'text-gray-300' : 'text-gray-600'} mb-1`}>Category</Text>
                    <Text className={`font-headline font-bold text-base ${categoryName === 'Select Category' ? isDark ? 'text-gray-400' : 'text-outline/60' : isDark ? 'text-dark-on-surface' : 'text-on-surface'}`} >
                      {categoryName}
                    </Text>
                    {showErrors && !selectedCategoryId && <Text accessibilityRole="alert" className="text-error text-xs mt-2">Choose a category</Text>}
                  </TouchableOpacity>
                </View>

                {/* Paid With Picker */}
                <View
                  style={[
                    styles.formFieldCard,
                    {
                      flex: 1,
                      minWidth: 0,
                      backgroundColor: isDark ? 'rgba(20, 30, 24, 0.90)' : 'rgba(255, 255, 255, 0.96)',
                      borderColor: isDark ? 'rgba(164, 243, 185, 0.16)' : 'rgba(0, 0, 0, 0.08)',
                    },
                  ]}
                >
                  <TouchableOpacity
                    accessibilityRole="button" accessibilityLabel={`${transactionType === 'income' ? 'Received in' : 'Paid with'}: ${accountName}`}
                    onPress={() => accountSheetRef.current?.snapToIndex(0)}
                    activeOpacity={0.85}
                    style={{ padding: 18 }}
                  >
                    <View className={`w-11 h-11 rounded-2xl ${isDark ? 'bg-secondary/20' : 'bg-secondary/10'} items-center justify-center mb-3`}>
                      <Wallet size={22} color={isDark ? '#818cf8' : '#4c56af'} />
                    </View>
                    <Text className={`font-label font-semibold text-sm ${isDark ? 'text-gray-300' : 'text-gray-600'} mb-1`}>
                      {transactionType === 'income' ? 'Received In' : 'Paid With'}
                    </Text>
                    <Text className={`font-headline font-bold text-base ${accountName === 'Select Account' ? isDark ? 'text-gray-400' : 'text-outline/60' : isDark ? 'text-dark-on-surface' : 'text-on-surface'}`} >
                      {accountName}
                    </Text>
                    {!selectedAccountId && accounts?.length === 0 && <Text className={`text-xs mt-2 ${isDark ? 'text-gray-300' : 'text-gray-600'}`}>Add cash, MoMo or bank</Text>}
                    {showErrors && !selectedAccountId && <Text accessibilityRole="alert" className="text-error text-xs mt-2">Choose an account</Text>}
                  </TouchableOpacity>
                </View>
              </View>

              {showErrors && !validDate(selectedDateStr) && <Text accessibilityRole="alert" className="text-error text-xs mb-2">Choose a valid date</Text>}
              {/* Interactive Date Selector */}
              <View
                style={[
                  styles.formFieldCard,
                  {
                    marginBottom: 14,
                    backgroundColor: isDark ? 'rgba(20, 30, 24, 0.90)' : 'rgba(255, 255, 255, 0.96)',
                    borderColor: isDark ? 'rgba(164, 243, 185, 0.16)' : 'rgba(0, 0, 0, 0.08)',
                  },
                ]}
              >
                <TouchableOpacity
                  accessibilityRole="button" accessibilityLabel={`Date: ${formatSelectedDateLabel(selectedDateStr)}`} accessibilityState={{expanded:showDateOptions}}
                  activeOpacity={0.85}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setShowDateOptions(!showDateOptions);
                  }}
                  style={{ padding: 18, width: '100%' }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0 }}>
                      <View className={`w-11 h-11 rounded-2xl ${isDark ? 'bg-white/10' : 'bg-black/5'} items-center justify-center`} style={{ marginRight: 14 }}>
                        <Calendar size={22} color={isDark ? '#b2b8b2' : '#40493d'} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text className={`font-label font-semibold text-sm ${isDark ? 'text-gray-300' : 'text-gray-600'} mb-1`}>Date</Text>
                        <Text className={`font-headline font-bold text-base ${isDark ? 'text-dark-on-surface' : 'text-on-surface'}`}>
                          {formatSelectedDateLabel(selectedDateStr)}
                        </Text>
                      </View>
                    </View>
                    <ChevronRight
                      size={20}
                      color={isDark ? '#9ca3af' : '#707a6c'}
                      style={{ transform: [{ rotate: showDateOptions ? '90deg' : '0deg' }] } as any}
                    />
                  </View>
                </TouchableOpacity>

                {showDateOptions && (
                  <View className="px-4 pb-4 pt-1 border-t border-outline-variant/10">
                    <View style={{flexDirection:compact?'column':'row',gap:8,marginTop:8}}>
                      <TouchableOpacity
                        onPress={() => {
                          setValue('transaction_date', toDateString(new Date()));
                          setShowNativeDatePicker(false);
                        }}
                        accessibilityRole="button" accessibilityLabel="Today" style={{minHeight:44,justifyContent:'center'}}
                        className={`flex-1 py-2.5 rounded-xl items-center ${selectedDateStr === toDateString(new Date()) ? 'bg-primary' : isDark ? 'bg-white/10' : 'bg-black/5'}`}
                      >
                        <Text className={`text-xs font-bold ${selectedDateStr === toDateString(new Date()) ? 'text-white' : isDark ? 'text-white' : 'text-charcoal'}`}>Today</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => {
                          const y = new Date();
                          y.setDate(y.getDate() - 1);
                          setValue('transaction_date', toDateString(y));
                          setShowNativeDatePicker(false);
                        }}
                        accessibilityRole="button" accessibilityLabel="Yesterday" style={{minHeight:44,justifyContent:'center'}}
                        className={`flex-1 py-2.5 rounded-xl items-center ${(() => { const y = new Date(); y.setDate(y.getDate() - 1); return selectedDateStr === toDateString(y); })() ? 'bg-primary' : isDark ? 'bg-white/10' : 'bg-black/5'}`}
                      >
                        <Text className={`text-xs font-bold ${(() => { const y = new Date(); y.setDate(y.getDate() - 1); return selectedDateStr === toDateString(y); })() ? 'text-white' : isDark ? 'text-white' : 'text-charcoal'}`}>Yesterday</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        accessibilityRole="button" accessibilityLabel="Pick a date" style={{minHeight:44,justifyContent:'center'}}
                        onPress={() => setShowNativeDatePicker(true)}
                        className={`flex-1 py-2.5 rounded-xl items-center ${isDark ? 'bg-white/10' : 'bg-black/5'}`}
                      >
                        <Text className={`text-xs font-bold ${isDark ? 'text-[#4ade80]' : 'text-primary'}`}>Pick Date...</Text>
                      </TouchableOpacity>
                    </View>

                    {showNativeDatePicker && (
                      <View className="mt-3">
                        <DateTimePicker
                          value={new Date(`${selectedDateStr}T12:00:00`)}
                          mode="date"
                          display={Platform.OS === 'ios' ? 'inline' : 'default'}
                          maximumDate={new Date()}
                          onChange={(_event, selectedDate) => {
                            if (Platform.OS !== 'ios') {
                              setShowNativeDatePicker(false);
                            }
                            if (selectedDate) {
                              setValue('transaction_date', toDateString(selectedDate));
                            }
                          }}
                        />
                      </View>
                    )}
                  </View>
                )}
              </View>

              {/* Note / Description */}
              <View
                style={[
                  styles.formFieldCard,
                  {
                    padding: 18,
                    marginBottom: 14,
                    backgroundColor: isDark ? 'rgba(20, 30, 24, 0.90)' : 'rgba(255, 255, 255, 0.96)',
                    borderColor: isDark ? 'rgba(164, 243, 185, 0.16)' : 'rgba(0, 0, 0, 0.08)',
                  },
                ]}
              >
                <Text className={`font-label font-semibold text-sm ${isDark ? 'text-gray-300' : 'text-gray-600'} mb-2`}>Note (Optional)</Text>
                <Controller
                  control={control}
                  name="description"
                  render={({ field: { onChange, onBlur, value } }) => (
                    <TextInput
                      className={`w-full font-body ${isDark ? 'text-dark-on-surface' : 'text-on-surface'} text-base`}
                      maxLength={255}
                      accessibilityLabel="Optional transaction note"
                      placeholder="e.g. Waakye lunch, Trotro to Circle..."
                      placeholderTextColor={isDark ? '#6b7280' : '#707a6c80'}
                      value={value}
                      onBlur={onBlur}
                      onChangeText={onChange}
                    />
                  )}
                />
              </View>

              {showErrors && (watch('description') || '').length > 255 && <Text accessibilityRole="alert" className="text-error text-xs mb-2">Keep notes under 256 characters.</Text>}
              {/* Progressive Disclosure: More details */}
              <View
                style={[
                  styles.formFieldCard,
                  {
                    backgroundColor: isDark ? 'rgba(20, 30, 24, 0.90)' : 'rgba(255, 255, 255, 0.96)',
                    borderColor: isDark ? 'rgba(164, 243, 185, 0.16)' : 'rgba(0, 0, 0, 0.08)',
                  },
                ]}
              >
                <TouchableOpacity
                  accessibilityRole="button" accessibilityLabel="More transaction details" accessibilityState={{ expanded: showMoreDetails }}
                  onPress={() => setShowMoreDetails(!showMoreDetails)}
                  activeOpacity={0.85}
                  style={{ padding: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
                >
                  <View style={{flex:1,minWidth:0,flexDirection:'row',alignItems:'center',flexWrap:'wrap'}}>
                    <Receipt size={18} color={isDark ? '#9ca3af' : '#707a6c'} />
                    <Text className={`ml-3 font-headline font-bold text-sm ${isDark ? 'text-dark-on-surface' : 'text-on-surface'}`}>
                      More details
                    </Text>
                    {(tags.length > 0 || receiptImage) && (
                      <View className="ml-2 px-2 py-0.5 rounded-full bg-primary/15">
                        <Text className="text-[10px] font-bold text-primary">
                          {tags.length + (receiptImage ? 1 : 0)} added
                        </Text>
                      </View>
                    )}
                  </View>
                  <ChevronRight
                    size={18}
                    color={isDark ? '#9ca3af' : '#707a6c'}
                    style={{ transform: [{ rotate: showMoreDetails ? '90deg' : '0deg' }] } as any}
                  />
                </TouchableOpacity>

                {showMoreDetails && (
                  <View className="px-4 pb-4 pt-2 border-t border-outline-variant/10">
                    {/* Cross-Platform Inline Tag Input */}
                    <Text className={`font-label font-semibold text-sm ${isDark ? 'text-gray-300' : 'text-gray-600'} mb-2`}>
                      Tags
                    </Text>
                    <View className="flex-row items-center space-x-2 mb-3">
                      <TextInput
                        value={tagInput}
                        onChangeText={setTagInput}
                        onSubmitEditing={handleAddInlineTag}
                        returnKeyType="done"
                        placeholder="Add a tag (e.g. food, work)"
                        placeholderTextColor={isDark ? '#6b7280' : '#9ca3af'}
                        className={`flex-1 px-3.5 py-2.5 rounded-xl font-body text-sm ${isDark ? 'bg-black/25 text-white' : 'bg-black/5 text-charcoal'}`}
                      />
                      <TouchableOpacity
                        onPress={handleAddInlineTag}
                        className="px-4 py-2.5 rounded-xl bg-primary flex-row items-center"
                      >
                        <Plus size={14} color="#fff" />
                        <Text className="text-white font-bold text-xs ml-1">Add</Text>
                      </TouchableOpacity>
                    </View>

                    {tags.length > 0 && (
                      <View className="flex-row flex-wrap mb-3">
                        {tags.map((tag) => (
                          <TouchableOpacity
                            key={tag}
                            onPress={() => setTags(tags.filter(t => t !== tag))}
                            className="mr-2 mb-2 px-3 py-1.5 rounded-full bg-primary/15 border border-primary/25 flex-row items-center space-x-1"
                          >
                            <Text className={`text-xs font-bold ${isDark ? 'text-[#4ade80]' : 'text-primary'}`}>#{tag}</Text>
                            <X size={12} color={isDark ? '#4ade80' : '#0d631b'} />
                          </TouchableOpacity>
                        ))}
                      </View>
                    )}

                    {/* Attach Receipt Button */}
                    <TouchableOpacity
                      onPress={handleAttachReceipt}
                      className={`mt-1 px-4 py-3 rounded-xl ${isDark ? 'bg-white/10' : 'bg-black/5'} flex-row items-center justify-center space-x-2`}
                    >
                      <Receipt size={16} color={isDark ? '#e5e7eb' : '#374151'} />
                      <Text className={`font-label text-xs font-bold ${isDark ? 'text-white' : 'text-charcoal'}`}>
                        {receiptImage ? 'Change Receipt Photo' : 'Attach Receipt Photo'}
                      </Text>
                    </TouchableOpacity>

                    {receiptImage && (
                      <View className="mt-3 items-start">
                        <View className="relative rounded-2xl overflow-hidden border border-outline-variant/20 shadow-sm w-28 h-28">
                          <Image source={{ uri: receiptImage }} className="w-full h-full" style={{ resizeMode: 'cover' }} />
                          <TouchableOpacity
                            onPress={() => setReceiptImage(null)}
                            className="absolute top-2 right-2 bg-black/60 w-6 h-6 rounded-full items-center justify-center"
                          >
                            <X size={10} color="white" />
                          </TouchableOpacity>
                        </View>
                      </View>
                    )}
                  </View>
                )}
              </View>
            </View>
          </View>
        </ScrollView>

      {/* Fixed action stays within the keyboard-aware layout. */}
      <View className="px-6 pt-2 pb-4">
        {showErrors && (amountError(watch('amount')) || !selectedAccountId || !selectedCategoryId || !validDate(selectedDateStr) || (watch('description') || '').length > 255) && <Text accessibilityRole="alert" style={{color:isDark?'#fecaca':'#991b1b', backgroundColor:isDark?'#391d25':'#fef2f2', borderRadius:12, padding:8, marginBottom:6, textAlign:'center'}}>Check the highlighted fields before saving.</Text>}
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ disabled: isSubmitting, busy: isSubmitting }}
          onPress={() => handleSubmit(onSubmit)()}
          disabled={isSubmitting}
          className={`w-full flex-row items-center justify-center space-x-3 py-4 rounded-[24px] shadow-2xl shadow-primary/30 ${isSubmitting ? 'bg-gray-400' : 'bg-primary'}`}
        >
          <Text className="text-white font-headline font-bold text-lg">{isSubmitting ? 'Saving…' : transactionType === 'income' ? 'Save Income' : 'Save Expense'}</Text>
          {isSubmitting ? <ActivityIndicator color="white" /> : <CheckCircle size={20} color="white" />}
        </TouchableOpacity>
      </View>
      </KeyboardAvoidingView>

      <AccountPicker 
        bottomSheetRef={accountSheetRef}
        type={transactionType}
        onSelect={(id, name) => {
          accountChosen.current = true;
          setValue('account_id', id);
          setAccountName(name);
        }} 
      />
      
      <CategoryPicker 
        bottomSheetRef={categorySheetRef} 
        type={transactionType}
        onSelect={(id, name) => {
          setValue('category_id', id);
          setCategoryName(name);
          const matched = categories?.find((c: any) => c.id === id);
          setCategoryColor(matched?.color || '#0d631b');
        }} 
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  formFieldCard: {
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
});

export default AddTransactionScreen;
