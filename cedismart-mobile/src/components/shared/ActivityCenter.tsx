import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Bell, X, ChevronLeft, ChevronRight } from 'lucide-react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Updates from 'expo-updates';
import { usePrivacy } from '../../stores/privacyStore';
import { useWalletStatus } from '../../services/walletSync';
import { queueFor, useOfflineStore } from '../../stores/offlineStore';
import { useAuthStore } from '../../stores/authStore';
import { useThemeStore } from '../../stores/themeStore';
import type { BudgetWarning } from '../../utils/budgetPresentation';
import { appVersion, checkForUpdates } from '../../services/appUpdates';
import { useInfiniteQuery } from '@tanstack/react-query';
import { loadSmartCategories, SMART_PAGE_SIZE, smartCategoryQueryKey, smartNoticeTitle, uniqueNotices } from '../../services/smartCategories';
import { SmartCategoryReview } from './SmartCategoryReview';

const changes = [
  ['Android build reliability', 'Use the official blur repository and deterministic compatible Android dependency resolution for more reliable builds.'],
  ['Cleaner welcome illustrations', 'Removed the overlapping illustration label so the animated phone and its navigation bar remain clean.'],
  ['A new first-run experience', 'Create your phone-number account first, then explore three concise introductions with larger moving cards. Skip anytime and get straight to Home. Returning users sign in as before; replay the full experience from Settings > Guides. Motion follows your accessibility preferences.'],
  ['Clean animated character artwork', 'The CediSmart assistant characters use purpose-built vector body, connected limbs, eyes and mouth layers. This removes gaps and missing accessories while retaining state-specific poses, volume-driven speech and reduced-motion support.'],
  ['Welcome to CediSmart', 'Each assistant answers a new call with their own professional introduction, using bundled voice audio. Switching assistants or returning to the app does not replay it.'],
  ['More expressive assistants', 'Akosua, Kwame and Esi now blink, respond to your voice, show distinct listening and thinking expressions, and move more naturally while speaking. System reduced-motion preferences are respected.'],
  ['Safer voice calls', 'Voice transaction retries preserve a single save reference. Uncertain saves ask you to check or retry safely, and calls stop capturing when the app leaves the foreground.'],
  ['Meet your assistants', 'Tap the mascot to switch between Akosua, Kwame and Esi. Hold a portrait to make it your default on this device.'],
  ['Hands-free calls', 'Tap the phone to talk. Captions are optional, and you can mute, change speakers or minimize the call. Your conversation continues in chat.'],
  ['Chat reactions and dictation', 'Double-tap a message to add a heart or hold it for more reactions. Tap the mic to dictate and review a draft before sending.'],
  ['Smart wallet categories', 'CediSmart recognizes common payment purposes, creates useful missing categories, and remembers choices you explicitly save. Open the notification bell to see categorization notices, review uncertain payments, edit or undo the category without changing balances.'],
  ['Optional AI assistant pilot', 'Settings > Security includes a private, read-only financial insights pilot. Only invited profiles can create a revocable access key; no account credentials, raw transactions, SMS or payment permissions are shared.'],
  ['Better Android notifications', 'CediSmart has its own status-bar icon. Successfully synced wallet transactions can show a pop-up and sound, subject to Android notification settings. Pending sync reminders stay quiet. Manage wallet sync notifications in Settings.'],
  ['Less clutter in Settings', 'Four section shortcuts appear by default. Tap See more to reveal all sections, or See less to collapse them.'],
  ['A cleaner Home', 'Home only shows a budget warning when spending approaches a limit. All budgets and the planned daily allowance now live in Budgets.'],
  ['Reports that explain your spending', 'Start with a monthly takeaway and readable expense categories, then explore trends and export your statement.'],
  ['Easier navigation and readability', 'Jump directly to Settings sections, recognize categories by distinct icons, and use larger touch targets and adaptable text.'],
  ['Pause and resume Android updates', 'Pause a download from the progress card or Settings, then continue without starting over. Interrupted downloads recover their saved progress when you reconnect or reopen CediSmart.'],
  ['One clear update action', 'Download, pause, resume, restart or install from the update card. A completed download stays saved if you leave the app or cancel Android installation.'],
  ['Faster APK verification', 'Android verifies the SHA-256 checksum and signing certificate directly. Completed downloads interrupted before verification can be recovered, and you only redownload if you choose to.'],
  ['A simpler Home', 'See spending this month first, add an expense in one tap, and review recent activity before budgets and tracked balances.'],
  ['Faster expense recording', 'Enter the amount first. The form remembers your last saved account and shows required field errors where you can correct them.'],
  ['Add an account without leaving the form', 'Create cash, MoMo or bank tracking inline. Enter an actual opening balance or choose to start tracking from zero.'],
  ['Clear save and edit feedback', 'Return to Home with an expense or income saved notice and an Edit shortcut. Offline saves are clearly labelled until confirmed.'],
  ['Easier corrections', 'Open a transaction to see the tracked account, edit the amount, notes, date or category, and pick a date from the calendar.'],
  ['CediSmart 2.2.0', 'Build 5 includes the earlier history, offline privacy and update-download fixes.'],
];

type Props = {
  transactions?: { id:string; transaction_type:string; amount:string; transaction_date:string; category?:{name:string} }[];
  budgetAlerts?: BudgetWarning[];
  releaseOnly?: boolean;
};

export function ActivityCenter({ transactions = [], budgetAlerts = [], releaseOnly }: Props) {
  const owner = useAuthStore(s => s.user?.id);
  const dark = useThemeStore(s => s.theme === 'dark');
  const { formatGHS, hidden: hideBalances } = usePrivacy();
  const offline = useOfflineStore(s => queueFor(s, owner).length);
  const { pendingAlerts, message } = useWalletStatus();
  const { isUpdatePending } = Updates.useUpdates();
  const [page, setPage] = useState<'alerts'|'changes'|'category'|null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const smart = useInfiniteQuery({
    queryKey: smartCategoryQueryKey(owner),
    queryFn: ({pageParam, signal}) => loadSmartCategories(owner!, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => last.has_more ? pages.length * SMART_PAGE_SIZE : undefined,
    enabled: !!owner && !releaseOnly,
    staleTime: 15000,
  });
  const smartItems = useMemo(() => uniqueNotices(smart.data?.pages || []), [smart.data]);
  const selected = smartItems.find(item => item.id === selectedId);
  useEffect(() => { setSelectedId(null); setPage(null); }, [owner]);
  const [seen, setSeen] = useState<string[]>([]);
  const seenRef = useRef<string[]>([]);
  const storage = 'activity-seen-' + owner;
  const release = 'release-' + (Updates.updateId || appVersion);
  const ink = dark ? '#edfff7' : '#10372c';
  const subtle = dark ? '#b4ccc2' : '#4c695e';
  const accent = dark ? '#90efc5' : '#00654d';
  const surface = dark ? '#10382d' : '#fff';
  useEffect(() => {
    seenRef.current = [];
    setSeen([]);
    if (!owner) return;
    let current = true;
    void AsyncStorage.getItem(storage)
      .then(ids => {
        if (!current) return;
        const restored = JSON.parse(ids || '[]');
        if (Array.isArray(restored)) {
          seenRef.current = Array.from(new Set([...seenRef.current, ...restored.filter(id => typeof id === 'string')])).slice(0,150);
          setSeen(seenRef.current);
        }
      }).catch(() => {});
    return () => { current = false; };
  }, [owner, storage]);

  const today = new Date().toISOString().slice(0,10);
  const entries: { id:string; title:string; body:string; open?:()=>void }[] = [
    { id: release, title: 'What’s new', body: 'See the latest improvements to CediSmart.', open: () => setPage('changes') },
  ];
  if (isUpdatePending) entries.unshift({ id:'update-'+release, title:'Update ready',body:'Restart to apply the download.',open:()=>void checkForUpdates(true) });
  if (pendingAlerts.length || offline) entries.push({id:'pending-'+pendingAlerts.length+'-'+offline,title:'Waiting to sync',body:`${pendingAlerts.length} wallet alerts · ${offline} manual entries`});
  if (message) entries.push({id:'wallet-'+message,title:'Wallet sync',body:message});
  for (const b of budgetAlerts) {
    const pct = Math.round(b.percent);
    entries.push({ id: 'budget-'+b.id+'-'+pct, title:b.name, body: hideBalances ? (b.over ? 'Budget limit reached.' : 'Approaching budget limit.') : pct+'% of this month’s limit used.' });
  }
  if (!transactions.some(t=>t.transaction_date===today)) entries.push({ id:today, title:'Daily reminder',body:'Review today’s spending and record any cash payments.' });
  const smartIds = new Set(smartItems.map(item => item.id));
  for (const item of smartItems) {
    entries.push({id:'smart-'+item.id,title:smartNoticeTitle(item),
      body:`${item.transaction_date} · ${formatGHS(item.amount)} · ${item.reason}`,
      open:()=>{setSelectedId(item.id);setPage('category');}});
  }
  for (const t of transactions.filter(t=>!smartIds.has(t.id))) entries.push({id:t.id,title:t.category?.name || 'Transaction',body:`${t.transaction_date} · ${t.transaction_type} · ${formatGHS(t.amount)}`});
  const unread = entries.filter(e=>!seen.includes(e.id)).length;
  const mark = (ids:string[]) => {
    if (!owner) return;
    const next = Array.from(new Set([...ids, ...seenRef.current])).slice(0,150);
    seenRef.current = next;
    setSeen(next);
    void AsyncStorage.setItem(storage, JSON.stringify(next)).catch(()=>{});
  };
  return <>
    <TouchableOpacity style={{minHeight:44,minWidth:44,justifyContent:'center',alignItems:'center'}} accessibilityRole="button"
      accessibilityLabel={releaseOnly ? 'What’s new' : `Notifications, ${unread} unread`}
      onPress={()=>{if(releaseOnly) mark([release]); else if(owner) void smart.refetch(); setPage(releaseOnly ? 'changes' : 'alerts');}}>
      {releaseOnly ? <Text style={{color:accent,fontWeight:'700'}}>What’s new</Text> : <>
        <Bell size={21} color={ink} />
        {!!unread && <View style={{position:'absolute',right:9,top:8,width:10,height:10,borderRadius:5,backgroundColor:'#0cb880'}}/>}
      </>}
    </TouchableOpacity>
    <Modal animationType="slide" visible={!!page} onRequestClose={()=>{if(page==='category'){setPage('alerts');setSelectedId(null);}else setPage(null);}}>
      <SafeAreaView style={{flex:1,backgroundColor:dark?'#062019':'#f3f8f5'}}>
        <View style={{paddingHorizontal:16,flexDirection:'row',alignItems:'center',gap:8}}>
          {(page==='changes' || page==='category') && !releaseOnly && <TouchableOpacity accessibilityLabel="Back to notifications" onPress={()=>{setSelectedId(null);setPage('alerts');}} style={{padding:10}}><ChevronLeft color={ink}/></TouchableOpacity>}
          <Text style={{fontSize:24,fontWeight:'700',color:ink,flex:1}}>{page==='alerts'?'Notifications':page==='category'?'Review category':'What’s new'}</Text>
          <TouchableOpacity accessibilityLabel="Close" onPress={()=>setPage(null)} style={{padding:12}}><X color={ink}/></TouchableOpacity>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:18,gap:12}}>
          {page==='changes' ? <>
            <Text style={{fontWeight:'700',color:accent}}>CediSmart {appVersion}</Text>
            {changes.map(([title,body])=><View key={title} style={{backgroundColor:surface,borderRadius:20,padding:18,gap:6}}>
              <Text style={{color:ink,fontWeight:'700',fontSize:17}}>{title}</Text>
              <Text style={{color:subtle,lineHeight:21}}>{body}</Text>
            </View>)}
          </> : page==='category' ? <>
            {owner && selected ? <SmartCategoryReview owner={owner} notice={selected} key={owner+'-'+selected.id+'-'+selected.category_id} dark={dark}
              onDone={()=>{mark(['smart-'+selected.id]);setSelectedId(null);setPage('alerts');}}
              onRefresh={()=>void smart.refetch()}/> : <Text style={{color:subtle}}>The transaction is no longer available. Return to notifications.</Text>}
          </> : <>
            <TouchableOpacity onPress={()=>mark(entries.map(e=>e.id))} style={{paddingVertical:8}}>
              <Text style={{color:accent,fontWeight:'700'}}>{unread?'Mark all as read':'Notifications read'}</Text>
            </TouchableOpacity>
            {smartItems.some(item => item.status === 'needs_review') && <Text accessibilityRole="header" style={{color:accent,fontWeight:'700'}}>{smartItems.filter(item => item.status === 'needs_review').length} wallet categorization suggestions to review</Text>}
            {smart.isLoading && <ActivityIndicator accessibilityLabel="Loading categorization notices" color={accent}/>}
            {smart.isError && <TouchableOpacity accessibilityRole="button" onPress={()=>void smart.refetch()} style={{minHeight:44,padding:12,backgroundColor:surface,borderRadius:12}}>
              <Text style={{color:subtle}}>Could not refresh wallet category notices. Tap to retry.</Text>
            </TouchableOpacity>}
            {entries.map(e=><TouchableOpacity key={e.id} onPress={()=>{ mark([e.id]); e.open?.(); }}
              style={{backgroundColor:surface,borderRadius:18,padding:16,flexDirection:'row',alignItems:'center',gap:12}}>
              <View style={{height:8,width:8,borderRadius:4,backgroundColor:seen.includes(e.id)?'#91a89c':accent}}/>
              <View style={{flex:1,gap:4}}>
                <Text style={{color:ink,fontWeight:'700',fontSize:16}}>{e.title}</Text>
                <Text style={{color:subtle,lineHeight:20}}>{e.body}</Text>
              </View>
              {e.open && <ChevronRight size={18} color={accent}/>}
            </TouchableOpacity>)}
            {smart.hasNextPage && <TouchableOpacity accessibilityRole="button" accessibilityState={{disabled:smart.isFetchingNextPage}} disabled={smart.isFetchingNextPage}
              onPress={()=>void smart.fetchNextPage()} style={{minHeight:48,justifyContent:'center',alignItems:'center',backgroundColor:surface,borderRadius:12}}>
              <Text style={{color:accent,fontWeight:'700'}}>{smart.isFetchingNextPage?'Loading…':'Load older wallet category notices'}</Text>
            </TouchableOpacity>}
          </>}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  </>;
}
