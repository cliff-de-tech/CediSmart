import React, { useMemo, useRef, useState, useEffect } from 'react';
import { ActivityIndicator, Alert, Keyboard, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { type InfiniteData, useQuery, useQueryClient } from '@tanstack/react-query';
import { profileGet } from '../../api/client';
import { useAuthStore } from '../../stores/authStore';
import { usePrivacy } from '../../stores/privacyStore';
import { CategoryIcon } from './CategoryIcon';
import { CategoryChange, CategoryOption, reviewSmartCategory, SmartCategoryNotice, SmartCategoryPage, smartCategoryQueryKey } from '../../services/smartCategories';

export function SmartCategoryReview({ owner, notice, dark, onDone, onRefresh }: {
  owner: string; notice: SmartCategoryNotice; dark: boolean;
  onDone: () => void; onRefresh: () => void;
}) {
  const { formatGHS } = usePrivacy();
  const client = useQueryClient();
  const [selected, setSelected] = useState(notice.category_id);
  const [createNew, setCreateNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [search, setSearch] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const current = () => alive.current && useAuthStore.getState().user?.id === owner;
  const { data: categories, isLoading, isError, refetch } = useQuery<CategoryOption[]>({
    queryKey: ['categories', notice.transaction_type, owner],
    queryFn: async () => (await profileGet<CategoryOption[]>(owner, '/categories/', {params: {type: notice.transaction_type}})).data,
    enabled: !!owner,
    refetchOnMount: 'always',
  });
  const filtered = useMemo(() => (categories || []).filter(item => item.name.toLowerCase().includes(search.trim().toLowerCase())), [categories, search]);
  const chosen = categories?.find(item => item.id === selected);
  const isBroad = !createNew && ['other expense','mobile money received'].includes(chosen?.name.toLowerCase() || '');
  const rememberEnabled = notice.can_remember && !isBroad;
  const save = async (change: CategoryChange) => {
    if (busy || !current()) return;
    Keyboard.dismiss();
    setBusy(true);
    setError('');
    try {
      const updated = await reviewSmartCategory(owner, notice, change);
      if (!current()) return;
      onDone();
      client.setQueryData<InfiniteData<SmartCategoryPage>>(smartCategoryQueryKey(owner), (old) => old ? { ...old, pages: old.pages.map((page) => ({ ...page, items: page.items.map((row: SmartCategoryNotice) => row.id === updated.id ? updated : row) })) } : old);
      // Existing profile-scoped caches; category-only decisions update reports
      // and budgets without rewriting amounts or account balances.
      void Promise.all([
        client.invalidateQueries({ queryKey: ['transactions'] }),
        client.invalidateQueries({ queryKey: ['budgets'] }),
        client.invalidateQueries({ queryKey: ['reports'] }),
        client.invalidateQueries({ queryKey: ['categories'] }),
      ]).catch(() => {});
    } catch (e: any) {
      if (!current()) return;
      const code = e?.response?.data?.error?.code;
      if (code === 'CATEGORY_CHANGED') {
        setError('This transaction changed elsewhere. Refresh the notice before saving.');
        void client.invalidateQueries({queryKey: smartCategoryQueryKey(owner)});
      } else if (code === 'CATEGORY_LIMIT_REACHED') setError('Your custom category limit is reached. Choose an existing category.');
      else if (code === 'CATEGORY_NAME_CONFLICT' || code === 'CATEGORY_NAME_DUPLICATE') setError('That name already exists or conflicts with a category. Choose a matching existing category.');
      else setError('Could not confirm your correction. Reconnect and refresh before retrying.');
    } finally {
      if (current()) setBusy(false);
    }
  };

  const ink = dark ? '#edfff7' : '#10372c', subtle = dark ? '#b4ccc2' : '#4c695e';
  const accent = dark ? '#90efc5' : '#00654d', surface = dark ? '#10382d' : '#fff';
  const inputStyle = { color: ink, backgroundColor: surface, padding: 12, minHeight: 48, borderRadius: 12, borderWidth: 1, borderColor: subtle };
  const button = (label: string, action: () => void, disabled = false, secondary = false) => (
    <TouchableOpacity accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled}
      onPress={action} style={{ minHeight: 48, borderRadius: 14, justifyContent: 'center', alignItems: 'center', padding: 12, backgroundColor: disabled ? (dark ? '#36463d' : '#d9e4dc') : secondary ? surface : '#0d631b' }}>
      <Text style={{fontWeight:'700', color: disabled || secondary ? subtle : '#fff', textAlign:'center'}}>{label}</Text>
    </TouchableOpacity>
  );

  return <View style={{gap:14}}>
    <View style={{padding:16, backgroundColor:surface, borderRadius:18, gap:8}}>
      <Text accessibilityRole="header" style={{color:ink,fontSize:20,fontWeight:'800'}}>{formatGHS(notice.amount)} · {notice.transaction_type === 'expense' ? 'Expense' : 'Income'}</Text>
      <Text style={{color:subtle}}>{notice.transaction_date} · Wallet sync</Text>
      {!!notice.description && <Text style={{color:ink,lineHeight:21}}>{notice.description}</Text>}
      <Text style={{color:accent,fontWeight:'700'}}>Current category: {notice.category_name}</Text>
      <Text style={{color:subtle,lineHeight:21}}>{notice.reason}</Text>
      {notice.status === 'edited' && <Text style={{color:subtle,lineHeight:20}}>Originally: {notice.initial_category_name}. {notice.initial_reason}</Text>}
      {notice.created_category && <Text style={{color:subtle}}>A new category was created: {notice.initial_category_name}.</Text>}
      <Text style={{color:subtle,fontSize:13}}>Only the category changes. Your amount, date and wallet balance stay the same.</Text>
    </View>
    {!!error && <Text accessibilityLiveRegion="polite" style={{color:dark?'#ffb4ab':'#9c241a',lineHeight:21}}>{error}</Text>}
    {button('Refresh transaction notice', onRefresh, busy, true)}
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>
      <TouchableOpacity accessibilityRole="button" accessibilityState={{selected:!createNew,disabled:busy}} disabled={busy}
        onPress={()=>setCreateNew(false)} style={{padding:12,minHeight:48,borderRadius:12,backgroundColor:surface,borderWidth:!createNew?2:0,borderColor:accent}}>
        <Text style={{color:ink,fontWeight:'700'}}>Choose existing</Text>
      </TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" accessibilityState={{selected:createNew,disabled:busy}} disabled={busy}
        onPress={()=>setCreateNew(true)} style={{padding:12,minHeight:48,borderRadius:12,backgroundColor:surface,borderWidth:createNew?2:0,borderColor:accent}}>
        <Text style={{color:ink,fontWeight:'700'}}>Create a category</Text>
      </TouchableOpacity>
    </View>
    {createNew ? <>
      <Text style={{color:subtle}}>The new category is created only when your correction saves successfully.</Text>
      <TextInput accessibilityLabel="New category name" placeholder="Category name" placeholderTextColor={subtle} style={inputStyle}
        value={newName} maxLength={64} onChangeText={setNewName} editable={!busy} />
    </> : <>
      <TextInput accessibilityLabel="Search categories" placeholder="Find a category" placeholderTextColor={subtle} style={inputStyle} value={search} onChangeText={setSearch} />
      {isLoading ? <ActivityIndicator color={accent} /> : isError && !categories ?
        button('Could not load categories. Retry',()=>void refetch(),busy,true)
        : <View style={{gap:6}}>
          {filtered.map(cat=><TouchableOpacity key={cat.id} accessibilityRole="radio" accessibilityState={{checked:selected===cat.id,disabled:busy}} disabled={busy}
            onPress={()=>{setSelected(cat.id);setRemember(false);}} style={{minHeight:48,alignItems:'center',padding:12,backgroundColor:surface,borderRadius:12,flexDirection:'row',gap:9,borderWidth:selected===cat.id?2:0,borderColor:accent}}>
            <CategoryIcon name={cat.name} icon={cat.icon} dark={dark} size={19}/>
            <Text style={{color:ink,flex:1,fontWeight:selected===cat.id?'700':'500'}}>{cat.name}</Text>
            {selected===cat.id && <Text style={{color:accent,fontWeight:'700'}}>Selected</Text>}
          </TouchableOpacity>)}
          {!filtered.length && <Text style={{color:subtle}}>No matching categories.</Text>}
        </View>}
    </>}
    {notice.can_remember && <View style={{backgroundColor:surface,borderRadius:14,padding:14,gap:6}}>
      <View style={{flexDirection:'row',alignItems:'center',gap:10}}>
        <Text style={{flex:1,color:ink,fontWeight:'700',lineHeight:21}}>Remember for similar future wallet payments</Text>
        <Switch accessibilityLabel="Remember this category for similar wallet payments" disabled={!rememberEnabled||busy} value={rememberEnabled && remember} onValueChange={setRemember}/>
      </View>
      <Text style={{color:subtle,lineHeight:19,fontSize:13}}>Use this only if payments to the same recipient are usually for this purpose.</Text>
    </View>}
    {button('Save category only', ()=>void save(createNew ? {new_category_name:newName.trim(),remember:rememberEnabled&&remember} : {category_id:selected,remember:rememberEnabled&&remember}), busy || (createNew ? !newName.trim() : !chosen))}
    {notice.can_undo && button('Undo automatic category',()=>Alert.alert('Undo automatic categorization?', 'The payment stays recorded. Its category returns to the review queue; a matching remembered preference, if used, is removed.', [
      {text:'Cancel',style:'cancel'},{text:'Undo',onPress:()=>void save({undo:true})}
    ]),busy,true)}
  </View>;
}
