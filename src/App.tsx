import React, { useState, useEffect, useRef, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  BarChart3, 
  TrendingUp, 
  TrendingDown, 
  FileText, 
  Database,
  Settings, 
  Layers, 
  Plus, 
  Menu, 
  X, 
  Layers3,
  Sparkles,
  RefreshCw,
  Clock,
  AlertCircle,
  RotateCcw,
  CheckCircle2,
  Calendar,
  FileSpreadsheet,
  Users,
  Lock,
  Search,
  History
} from 'lucide-react';

import { Transaction, Category, UserProfile, RecurringBill, Client, InvoiceRecord } from './types';
import { 
  DEFAULT_CATEGORIES, 
  DEFAULT_PROFILE, 
  STORAGE_KEYS, 
  getStarterTransactions, 
  formatCurrency 
} from './utils/financeUtils';
import { 
  loadDurableData, 
  persistTransactions, 
  persistCategories, 
  persistProfile, 
  persistRecurringBills,
  persistClients,
  persistInvoices,
  deleteBusinessWorkspaceData,
  getOrCreateWorkspaceUserId,
  clearAllReceiptImages,
  StoragePersistResult
} from './utils/indexedDbStorage';
import { processBillPayment } from './utils/recurringService';
import {
  isSubscriptionActive,
  parseExpiryTimestampMs,
  verifyPaymentOnServer,
  checkSubscriptionStatusOnServer,
  sanitizeRestoredProfile
} from './utils/subscriptionService';
import { getAuthRecord, isSessionUnlocked, lockSession, resetAuthData } from './utils/authService';

// Modular Views
import { DashboardView } from './components/DashboardView';
import { ExpensesView } from './components/ExpensesView';
import { IncomeView } from './components/IncomeView';
import { ClientsView } from './components/ClientsView';
import { ReportsView } from './components/ReportsView';
import { StatementsView } from './components/StatementsView';
import { AnalyticsView } from './components/AnalyticsView';
import { BackupRestoreView } from './components/BackupRestoreView';
import { SettingsView } from './components/SettingsView';
import { OnboardingWizard } from './components/OnboardingWizard';
import { SubscriptionView } from './components/SubscriptionView';
import { UpgradeModal } from './components/UpgradeModal';
import { PrivacyPolicyView } from './components/PrivacyPolicyView';
import { TermsOfServiceView } from './components/TermsOfServiceView';
import { AboutView } from './components/AboutView';
import { HelpSupportView } from './components/HelpSupportView';
import { BatchReceiptModal } from './components/BatchReceiptModal';
import { RecurringBillsModal } from './components/RecurringBillsModal';
import { InvoiceModal } from './components/InvoiceModal';
import { AuthScreen } from './components/AuthScreen';

export default function App() {
  // Navigation active tab State
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(false);

  // Core database values
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [profile, setProfile] = useState<UserProfile>(DEFAULT_PROFILE);
  const [recurringBills, setRecurringBills] = useState<RecurringBill[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [invoiceInitialClient, setInvoiceInitialClient] = useState<Client | null>(null);
  const [isDark, setIsDark] = useState<boolean>(false);
  const [isDataLoaded, setIsDataLoaded] = useState<boolean>(false);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);

  // Corporate Multiple-business Entities state
  const [businessesList, setBusinessesList] = useState<{ id: string; name: string }[]>([]);
  const [activeBusinessId, setActiveBusinessId] = useState<string>('default');
  const activeBusinessIdRef = useRef<string>('default');
  const profileRef = useRef<UserProfile>(DEFAULT_PROFILE);
  useEffect(() => {
    activeBusinessIdRef.current = activeBusinessId;
  }, [activeBusinessId]);
  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  // Modals state
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);
  const [upgradeReason, setUpgradeReason] = useState('');
  const [batchReceiptsOpen, setBatchReceiptsOpen] = useState(false);
  const [recurringBillsOpen, setRecurringBillsOpen] = useState(false);
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);

  // Undo delete notification state
  const [undoToast, setUndoToast] = useState<{ message: string; tx: Transaction } | null>(null);
  const undoTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Flag to automatically trigger Add transaction dialog on page transition
  const [autoOpenFormType, setAutoOpenFormType] = useState<'none' | 'income' | 'expense'>('none');
  const [autoOpenClient, setAutoOpenClient] = useState<{ id?: string; name: string } | null>(null);

  // Profile Dropdown state
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [billingNotification, setBillingNotification] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  // Public pre-login legal route state (/privacy and /terms accessible without PIN login)
  const [publicLegalView, setPublicLegalView] = useState<'privacy' | 'terms' | null>(() => {
    if (typeof window === 'undefined') return null;
    const p = window.location.pathname.toLowerCase().replace(/\/+$/, '');
    if (p === '/privacy' || p === '/privacy-policy') return 'privacy';
    if (p === '/terms' || p === '/terms-of-service') return 'terms';
    return null;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const p = window.location.pathname.toLowerCase().replace(/\/+$/, '');
      if (p === '/privacy' || p === '/privacy-policy') {
        setPublicLegalView('privacy');
      } else if (p === '/terms' || p === '/terms-of-service') {
        setPublicLegalView('terms');
      } else {
        setPublicLegalView(null);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const openPublicLegalPage = (page: 'privacy' | 'terms') => {
    if (page === 'privacy') {
      if (typeof window !== 'undefined') {
        window.location.assign('/privacy-policy');
      }
      return;
    }
    setPublicLegalView(page);
    if (typeof window !== 'undefined') {
      const targetPath = '/terms';
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    }
  };

  const handleNavigateTab = (tab: string) => {
    if (tab === 'privacy') {
      if (typeof window !== 'undefined') {
        window.location.assign('/privacy-policy');
      }
      return;
    }
    setActiveTab(tab);
  };

  const closePublicLegalPage = () => {
    setPublicLegalView(null);
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.history.pushState({}, '', '/');
    }
  };

  // 6-digit PIN Authentication state (Pro App Lock feature; never locks out expired subscribers)
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return isSessionUnlocked();
  });

  const handleAuthenticated = (userName: string) => {
    setIsAuthenticated(true);
    const current = profileRef.current;
    if (!current.ownerName || current.ownerName === 'Business Owner') {
      handleUpdateProfile({
        ...current,
        ownerName: userName,
        onboarded: true,
        appLockEnabled: true,
      });
    }
  };

  const handleLockApp = () => {
    const currentlyPro = isSubscriptionActive(profileRef.current);
    if (!currentlyPro) {
      setProfileMenuOpen(false);
      handleUpgradeTrigger('6-digit PIN App Lock workspace protection is a Pro feature.');
      return;
    }
    if (!getAuthRecord()) {
      setProfileMenuOpen(false);
      setActiveTab('settings');
      setBillingNotification({
        type: 'info',
        message: 'Set up your 6-digit App Lock PIN in Settings before locking the workspace.',
      });
      return;
    }
    if (profileRef.current.appLockEnabled === false) {
      handleUpdateProfile({ ...profileRef.current, appLockEnabled: true });
    }
    lockSession();
    setIsAuthenticated(false);
    setProfileMenuOpen(false);
  };

  // Global Header Real-Time Search State
  const [globalSearchQuery, setGlobalSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchContainerRef = useRef<HTMLDivElement>(null);

  // Recent Searches state (persisted in localStorage, tracking the last 3-5 queries)
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const saved = localStorage.getItem('bet_recent_searches');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 5);
        }
      }
    } catch (_e) {
      // fallback
    }
    return [];
  });

  const addRecentSearch = (query: string) => {
    const trimmed = query.trim();
    if (!trimmed || trimmed.length < 2) return;
    setRecentSearches((prev) => {
      const updated = [trimmed, ...prev.filter((item) => item.toLowerCase() !== trimmed.toLowerCase())].slice(0, 5);
      try {
        localStorage.setItem('bet_recent_searches', JSON.stringify(updated));
      } catch (e) {}
      return updated;
    });
  };

  const handleRemoveRecentSearch = (termToRemove: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setRecentSearches((prev) => {
      const updated = prev.filter((item) => item.toLowerCase() !== termToRemove.toLowerCase());
      try {
        localStorage.setItem('bet_recent_searches', JSON.stringify(updated));
      } catch (e) {}
      return updated;
    });
  };

  const handleClearAllRecentSearches = (e: React.MouseEvent) => {
    e.stopPropagation();
    setRecentSearches([]);
    try {
      localStorage.removeItem('bet_recent_searches');
    } catch (e) {}
  };

  // Global real-time search filtering across description, client, and category
  const searchResults = useMemo(() => {
    if (!globalSearchQuery.trim()) return [];
    const q = globalSearchQuery.toLowerCase().trim();
    return transactions.filter((t) => {
      const descMatch = (t.description || '').toLowerCase().includes(q);
      const catMatch = (t.category || '').toLowerCase().includes(q);
      const clientMatch = (t.clientName || '').toLowerCase().includes(q);
      const projectMatch = (t.project || '').toLowerCase().includes(q);
      const notesMatch = (t.notes || '').toLowerCase().includes(q);
      const accountMatch = (t.account || '').toLowerCase().includes(q);
      const amountMatch = String(t.amount).includes(q);
      return descMatch || catMatch || clientMatch || projectMatch || notesMatch || accountMatch || amountMatch;
    });
  }, [transactions, globalSearchQuery]);

  const searchExpenseMatches = useMemo(() => searchResults.filter((t) => t.type === 'expense'), [searchResults]);
  const searchIncomeMatches = useMemo(() => searchResults.filter((t) => t.type === 'income'), [searchResults]);

  // Global Keyboard Shortcuts (⌘K / Ctrl+K and Escape) & Click Outside Handler
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setIsSearchOpen(true);
      } else if (e.key === 'Escape') {
        setIsSearchOpen(false);
        searchInputRef.current?.blur();
      }
    };

    const handleClickOutside = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setIsSearchOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  // Time tracker for header
  const [systemTime, setSystemTime] = useState(new Date());

  // Guard against race where IndexedDB hydration finishes after PayPal return verification
  const paypalReturnVerifiedRef = useRef<boolean>(false);

  // Check for PayPal return or cancel query parameters
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const urlParams = new URLSearchParams(window.location.search);
    const billingStatus = urlParams.get('billing');
    const sessionId = urlParams.get('session_id');
    const rawPlan = (urlParams.get('plan') || 'pro_monthly').toLowerCase();
    const planCode: 'pro_monthly' | 'pro_yearly' = rawPlan === 'pro_yearly' ? 'pro_yearly' : 'pro_monthly';
    const subId = urlParams.get('subscription_id') || urlParams.get('token');

    if (billingStatus === 'success' && subId) {
      const verifyReturn = async () => {
        try {
          setBillingNotification({
            type: 'info',
            message: 'Verifying your PayPal subscription status with PayPal servers...',
          });
          const result = await verifyPaymentOnServer({
            sessionId: sessionId || `sess_return_${Date.now()}`,
            planCode,
            billingCountry: 'INTL',
            provider: 'paypal',
            userId: getOrCreateWorkspaceUserId(),
            paypal_subscription_id: subId,
          });

          if (result.success && result.subscription) {
            paypalReturnVerifiedRef.current = true;
            setProfile((prev) => {
              const updated: UserProfile = {
                ...prev,
                billingCountry: 'INTL',
                subscriptionPlan: result.subscription!.planCode,
                subscriptionStatus: result.subscription!.status,
                subscriptionExpiry: result.subscription!.expiryDate,
                subscriptionId: result.subscription!.subscriptionId,
                subscriptionProvider: result.subscription!.provider,
                subscriptionInterval: result.subscription!.interval,
                subscriptionCurrency: result.subscription!.currency,
                subscriptionAmount: result.subscription!.amount,
                subscriptionSignature: result.subscription!.signature,
                subscriptionLastVerified: new Date().toISOString(),
                cancelAtPeriodEnd: result.subscription!.status === 'cancelled',
              };
              persistProfile(updated, activeBusinessIdRef.current).then(handlePersistFeedback);
              return updated;
            });
            setBillingNotification({
              type: 'success',
              message: 'Your PayPal subscription has been verified and Pro features are activated.',
            });
          } else {
            setBillingNotification({
              type: 'error',
              message: result.error || 'PayPal payment could not be verified on the server.',
            });
          }
        } catch (err: any) {
          setBillingNotification({
            type: 'error',
            message: err.message || 'PayPal payment verification failed.',
          });
        } finally {
          window.history.replaceState({}, document.title, window.location.pathname);
        }
      };
      verifyReturn();
    } else if (billingStatus === 'cancelled') {
      setBillingNotification({
        type: 'info',
        message: 'PayPal subscription checkout was cancelled.',
      });
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, []);

  const handlePersistFeedback = (res: StoragePersistResult) => {
    if (!res.ok) {
      setStorageWarning(
        res.error || 'Unable to save your latest change to device storage. Please export a JSON backup immediately.'
      );
    } else if (res.persistedTo === 'localStorage' && res.error) {
      setStorageWarning(res.error);
    }
  };

  // 1. Initial Durable Database Hydration (IndexedDB v3 + lossless localStorage migration)
  useEffect(() => {
    const hasPendingPayPalReturn =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('billing') === 'success';

    const initData = async () => {
      try {
        const storedActiveBiz = (() => {
          try {
            return localStorage.getItem('finance_app_active_business_id') || 'default';
          } catch {
            return 'default';
          }
        })();
        setActiveBusinessId(storedActiveBiz);
        activeBusinessIdRef.current = storedActiveBiz;

        const data = await loadDurableData(storedActiveBiz);
        setTransactions(data.transactions);
        setCategories(data.categories);
        const loadedProf: UserProfile = {
          ...data.profile,
          workspaceUserId: data.profile.workspaceUserId || getOrCreateWorkspaceUserId(),
        };
        setProfile((prev) => {
          // Never overwrite a newer PayPal return verification that completed while IndexedDB was loading
          if (paypalReturnVerifiedRef.current) {
            return {
              ...loadedProf,
              billingCountry: prev.billingCountry,
              subscriptionPlan: prev.subscriptionPlan,
              subscriptionStatus: prev.subscriptionStatus,
              subscriptionExpiry: prev.subscriptionExpiry,
              subscriptionId: prev.subscriptionId,
              subscriptionProvider: prev.subscriptionProvider,
              subscriptionInterval: prev.subscriptionInterval,
              subscriptionCurrency: prev.subscriptionCurrency,
              subscriptionAmount: prev.subscriptionAmount,
              cancelAtPeriodEnd: prev.cancelAtPeriodEnd,
              subscriptionSignature: prev.subscriptionSignature,
              subscriptionLastVerified: prev.subscriptionLastVerified,
            };
          }
          return loadedProf;
        });
        setRecurringBills(data.recurringBills || []);
        setClients(data.clients || []);
        setInvoices(data.invoices || []);
        if (data.storageWarning) {
          setStorageWarning(data.storageWarning);
        }

        // Centralized Entitlement Integrity: verify stored subscription without downgrading on transient outages.
        // Skip if PayPal return redirect is actively verifying a brand-new subscription on this mount.
        const plan = (loadedProf.subscriptionPlan || 'free').toLowerCase();
        if (!hasPendingPayPalReturn && !paypalReturnVerifiedRef.current && (plan !== 'free' || Boolean(loadedProf.subscriptionId))) {
          if (loadedProf.subscriptionId) {
            checkSubscriptionStatusOnServer(
              loadedProf.subscriptionId,
              loadedProf.subscriptionProvider,
              loadedProf.subscriptionSignature
            )
              .then((res) => {
                if (paypalReturnVerifiedRef.current) return;
                if (res.uncertain) {
                  // Transient server/provider outage: preserve existing valid subscriber unless local expiry passed
                  const expMs = parseExpiryTimestampMs(loadedProf.subscriptionExpiry);
                  if (!isNaN(expMs) && expMs <= Date.now()) {
                    setProfile((prev) => {
                      const updated: UserProfile = {
                        ...prev,
                        subscriptionStatus: 'expired',
                      };
                      persistProfile(updated, activeBusinessIdRef.current).then(handlePersistFeedback);
                      return updated;
                    });
                  }
                  return;
                }
                if (res.success && res.subscription) {
                  const subStatus = (res.subscription.status || '').toLowerCase();
                  const expMs = parseExpiryTimestampMs(res.subscription.expiryDate || loadedProf.subscriptionExpiry);
                  const isActive =
                    subStatus === 'active' ||
                    (subStatus === 'cancelled' && !isNaN(expMs) && expMs > Date.now());
                  setProfile((prev) => {
                    const updated: UserProfile = isActive
                      ? {
                          ...prev,
                          subscriptionPlan: res.subscription!.planCode || prev.subscriptionPlan,
                          subscriptionStatus: subStatus as UserProfile['subscriptionStatus'],
                          subscriptionExpiry: res.subscription!.expiryDate || prev.subscriptionExpiry,
                          cancelAtPeriodEnd: Boolean(res.subscription!.cancelAtPeriodEnd),
                          subscriptionSignature: res.subscription!.signature || prev.subscriptionSignature,
                          subscriptionLastVerified: new Date().toISOString(),
                        }
                      : {
                          ...prev,
                          subscriptionPlan: res.subscription!.planCode || prev.subscriptionPlan,
                          subscriptionStatus: (subStatus || 'expired') as UserProfile['subscriptionStatus'],
                          subscriptionExpiry: res.subscription!.expiryDate || prev.subscriptionExpiry,
                          cancelAtPeriodEnd: Boolean(res.subscription!.cancelAtPeriodEnd),
                          subscriptionSignature: res.subscription!.signature || prev.subscriptionSignature,
                          subscriptionLastVerified: new Date().toISOString(),
                        };
                    persistProfile(updated, activeBusinessIdRef.current).then(handlePersistFeedback);
                    return updated;
                  });
                } else if (res.uncertain === false) {
                  // Explicitly not found (404) in persistent billing DB -> revert entitlement cleanly (data & subscriptionId stay safe)
                  setProfile((prev) => {
                    const updated: UserProfile = {
                      ...prev,
                      subscriptionStatus: 'expired',
                    };
                    persistProfile(updated, activeBusinessIdRef.current).then(handlePersistFeedback);
                    return updated;
                  });
                }
              })
              .catch(() => {
                if (paypalReturnVerifiedRef.current) return;
                // Offline / network error: preserve until local paid expiry passes
                const expMs = parseExpiryTimestampMs(loadedProf.subscriptionExpiry);
                if (!isNaN(expMs) && expMs <= Date.now()) {
                  setProfile((prev) => {
                    const updated: UserProfile = {
                      ...prev,
                      subscriptionStatus: 'expired',
                    };
                    persistProfile(updated, activeBusinessIdRef.current).then(handlePersistFeedback);
                    return updated;
                  });
                }
              });
          } else {
            // Local Pro flag with zero subscription ID -> revert to Free without touching financial records
            const updated: UserProfile = {
              ...loadedProf,
              subscriptionPlan: 'free',
              subscriptionStatus: 'expired',
            };
            setProfile(updated);
            persistProfile(updated, storedActiveBiz).then(handlePersistFeedback);
          }
        }

        // Multiple businesses list
        const storedBusinesses = localStorage.getItem('finance_app_businesses_list');
        if (storedBusinesses) {
          const parsedBiz = JSON.parse(storedBusinesses);
          if (Array.isArray(parsedBiz) && parsedBiz.length > 0) {
            setBusinessesList(parsedBiz);
          } else {
            const defaultCompanyList = [{ id: 'default', name: data.profile.businessName || 'Business Workspace' }];
            setBusinessesList(defaultCompanyList);
            localStorage.setItem('finance_app_businesses_list', JSON.stringify(defaultCompanyList));
          }
        } else {
          const defaultCompanyList = [{ id: 'default', name: data.profile.businessName || 'Business Workspace' }];
          setBusinessesList(defaultCompanyList);
          localStorage.setItem('finance_app_businesses_list', JSON.stringify(defaultCompanyList));
        }
      } catch (err) {
        console.warn('Initialization error:', err);
        setStorageWarning('Could not fully initialize local database storage. Export a backup if you have existing data.');
      } finally {
        setIsDataLoaded(true);
      }
    };

    initData();

    // Theme settings
    const storedTheme = localStorage.getItem(STORAGE_KEYS.THEME);
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    setIsDark(storedTheme ? storedTheme === 'dark' : prefersDark);

    const timer = setInterval(() => setSystemTime(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  // Sync Dark Mode to root HTML element
  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
      localStorage.setItem(STORAGE_KEYS.THEME, 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem(STORAGE_KEYS.THEME, 'light');
    }
  }, [isDark]);

  // Synchronize state updates to Durable Storage (scoped per activeBusinessId)
  const updateTransactionsState = (updater: Transaction[] | ((prev: Transaction[]) => Transaction[])) => {
    setTransactions((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      persistTransactions(next, activeBusinessIdRef.current).then(handlePersistFeedback);
      return next;
    });
  };

  const updateCategoriesState = (updater: Category[] | ((prev: Category[]) => Category[])) => {
    setCategories((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      persistCategories(next, activeBusinessIdRef.current).then(handlePersistFeedback);
      return next;
    });
  };

  const handleUpdateProfile = (updatedProfile: UserProfile) => {
    const withUserId: UserProfile = {
      ...updatedProfile,
      workspaceUserId: updatedProfile.workspaceUserId || getOrCreateWorkspaceUserId(),
    };
    setProfile(withUserId);
    persistProfile(withUserId, activeBusinessIdRef.current).then(handlePersistFeedback);

    setBusinessesList((prev) => {
      const updated = prev.map((b) => (b.id === activeBusinessIdRef.current ? { ...b, name: withUserId.businessName } : b));
      try {
        localStorage.setItem('finance_app_businesses_list', JSON.stringify(updated));
      } catch {
        // Ignore
      }
      return updated;
    });
  };

  const updateRecurringBillsState = (updater: RecurringBill[] | ((prev: RecurringBill[]) => RecurringBill[])) => {
    setRecurringBills((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      persistRecurringBills(next, activeBusinessIdRef.current).then(handlePersistFeedback);
      return next;
    });
  };

  const updateClientsState = (updater: Client[] | ((prev: Client[]) => Client[])) => {
    setClients((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      persistClients(next, activeBusinessIdRef.current).then(handlePersistFeedback);
      return next;
    });
  };

  const updateInvoicesState = (updater: InvoiceRecord[] | ((prev: InvoiceRecord[]) => InvoiceRecord[])) => {
    setInvoices((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      persistInvoices(next, activeBusinessIdRef.current).then(handlePersistFeedback);
      return next;
    });
  };

  const handleSaveInvoice = (inv: InvoiceRecord) => {
    updateInvoicesState((prev) => {
      const exists = prev.some((i) => i.id === inv.id);
      return exists ? prev.map((i) => (i.id === inv.id ? inv : i)) : [inv, ...prev];
    });
  };

  const handleSaveClient = (client: Client) => {
    updateClientsState((prev) => {
      const exists = prev.some((c) => c.id === client.id);
      return exists ? prev.map((c) => (c.id === client.id ? client : c)) : [client, ...prev];
    });
  };

  const handleArchiveClient = (clientId: string) => {
    updateClientsState((prev) =>
      prev.map((c) => (c.id === clientId ? { ...c, isArchived: true, updatedAt: new Date().toISOString() } : c))
    );
  };

  const handleUnarchiveClient = (clientId: string) => {
    updateClientsState((prev) =>
      prev.map((c) => (c.id === clientId ? { ...c, isArchived: false, updatedAt: new Date().toISOString() } : c))
    );
  };

  const isPremium = isSubscriptionActive(profile);

  // Merge structured IndexedDB invoice count with legacy invoice transactions (deduped by invoiceNumber)
  const invoiceCount = useMemo(() => {
    const knownDocNums = new Set(invoices.map((i) => i.documentNumber));
    let legacyCount = 0;
    for (const t of transactions) {
      if (t.invoiceNumber && knownDocNums.has(t.invoiceNumber)) continue;
      if (
        t.isInvoice ||
        (t.description || '').startsWith('Invoice #') ||
        (t.description || '').startsWith('Estimate #')
      ) {
        legacyCount++;
      }
    }
    return invoices.length + legacyCount;
  }, [invoices, transactions]);

  const daysUntilExpiry = profile.subscriptionExpiry
    ? (() => {
        const expMs = parseExpiryTimestampMs(profile.subscriptionExpiry);
        return isNaN(expMs) ? null : Math.ceil((expMs - Date.now()) / (1000 * 60 * 60 * 24));
      })()
    : null;

  const handleUpgradeTrigger = (reason?: string) => {
    setUpgradeReason(reason || '');
    setUpgradeModalOpen(true);
  };

  // Multiple Business Switcher actions (full IndexedDB workspace scoping)
  const handleSwitchBusiness = async (newBizId: string) => {
    const prevProfile = profileRef.current;
    setActiveBusinessId(newBizId);
    activeBusinessIdRef.current = newBizId;
    try {
      localStorage.setItem('finance_app_active_business_id', newBizId);
    } catch {
      // Ignore
    }

    const data = await loadDurableData(newBizId);
    setTransactions(data.transactions);
    setCategories(data.categories);
    setRecurringBills(data.recurringBills || []);
    setClients(data.clients || []);
    setInvoices(data.invoices || []);
    if (data.storageWarning) setStorageWarning(data.storageWarning);

    // Keep verified account-level subscription state consistent across workspaces
    const bizName = businessesList.find((b) => b.id === newBizId)?.name || data.profile.businessName;
    const syncedProfile: UserProfile = {
      ...data.profile,
      businessName: bizName || prevProfile.businessName,
      onboarded: true,
      workspaceUserId: prevProfile.workspaceUserId || data.profile.workspaceUserId || getOrCreateWorkspaceUserId(),
      appLockEnabled: prevProfile.appLockEnabled,
      billingCountry: prevProfile.billingCountry,
      subscriptionPlan: prevProfile.subscriptionPlan,
      subscriptionStatus: prevProfile.subscriptionStatus,
      subscriptionExpiry: prevProfile.subscriptionExpiry,
      subscriptionId: prevProfile.subscriptionId,
      subscriptionProvider: prevProfile.subscriptionProvider,
      subscriptionInterval: prevProfile.subscriptionInterval,
      subscriptionCurrency: prevProfile.subscriptionCurrency,
      subscriptionAmount: prevProfile.subscriptionAmount,
      cancelAtPeriodEnd: prevProfile.cancelAtPeriodEnd,
      subscriptionSignature: prevProfile.subscriptionSignature,
      subscriptionLastVerified: prevProfile.subscriptionLastVerified,
    };
    setProfile(syncedProfile);
    persistProfile(syncedProfile, newBizId).then(handlePersistFeedback);
  };

  const handleCreateBusiness = async (name: string) => {
    if (!isPremium && businessesList.length >= 1) {
      handleUpgradeTrigger('Managing separate corporate entities is a Pro capability.');
      return;
    }
    const newId = `biz_${Date.now()}`;
    const updatedList = [...businessesList, { id: newId, name }];
    setBusinessesList(updatedList);
    try {
      localStorage.setItem('finance_app_businesses_list', JSON.stringify(updatedList));
    } catch {
      // Ignore
    }
    const newProfile: UserProfile = {
      ...DEFAULT_PROFILE,
      businessName: name,
      ownerName: profileRef.current.ownerName,
      email: profileRef.current.email,
      currency: profileRef.current.currency,
      taxRate: profileRef.current.taxRate,
      onboarded: true,
      workspaceUserId: profileRef.current.workspaceUserId || getOrCreateWorkspaceUserId(),
      appLockEnabled: profileRef.current.appLockEnabled,
      billingCountry: profileRef.current.billingCountry,
      subscriptionPlan: profileRef.current.subscriptionPlan,
      subscriptionStatus: profileRef.current.subscriptionStatus,
      subscriptionExpiry: profileRef.current.subscriptionExpiry,
      subscriptionId: profileRef.current.subscriptionId,
      subscriptionProvider: profileRef.current.subscriptionProvider,
      subscriptionInterval: profileRef.current.subscriptionInterval,
      subscriptionCurrency: profileRef.current.subscriptionCurrency,
      subscriptionAmount: profileRef.current.subscriptionAmount,
      cancelAtPeriodEnd: profileRef.current.cancelAtPeriodEnd,
      subscriptionSignature: profileRef.current.subscriptionSignature,
      subscriptionLastVerified: profileRef.current.subscriptionLastVerified,
    };
    await persistProfile(newProfile, newId);
    await handleSwitchBusiness(newId);
  };

  const handleDeleteBusiness = async (targetId: string) => {
    if (targetId === 'default') return;
    const updatedList = businessesList.filter((b) => b.id !== targetId);
    setBusinessesList(updatedList);
    try {
      localStorage.setItem('finance_app_businesses_list', JSON.stringify(updatedList));
      localStorage.removeItem(`finance_app_transactions_${targetId}`);
      localStorage.removeItem(`finance_app_categories_${targetId}`);
      localStorage.removeItem(`finance_app_profile_${targetId}`);
      localStorage.removeItem(`finance_app_clients_${targetId}`);
      localStorage.removeItem(`finance_app_recurring_bills_${targetId}`);
      localStorage.removeItem(`finance_app_invoices_${targetId}`);
    } catch {
      // Ignore
    }
    await deleteBusinessWorkspaceData(targetId);
    await handleSwitchBusiness('default');
  };

  // Transactions CRUD Action Operators (functional updaters prevent stale drops)
  const handleAddTransaction = (newTx: Omit<Transaction, 'id'>) => {
    const freshPayload: Transaction = {
      ...newTx,
      businessId: activeBusinessIdRef.current,
      id: `tx_${Date.now()}_${Math.floor(Math.random() * 100000)}`,
      createdAt: newTx.createdAt || new Date().toISOString(),
    };
    updateTransactionsState((prev) => [freshPayload, ...prev]);
  };

  const handleAddTransactions = (newTxs: Omit<Transaction, 'id'>[]) => {
    if (newTxs.length === 0) return;
    const nowIso = new Date().toISOString();
    const baseTs = Date.now();
    const freshPayloads: Transaction[] = newTxs.map((tx, idx) => ({
      ...tx,
      businessId: activeBusinessIdRef.current,
      id: `tx_${baseTs}_${idx}_${Math.floor(Math.random() * 100000)}`,
      createdAt: tx.createdAt || nowIso,
    }));
    updateTransactionsState((prev) => [...freshPayloads, ...prev]);
  };

  const handleEditTransaction = (id: string, updatedPayload: Partial<Transaction>) => {
    updateTransactionsState((prev) =>
      prev.map((t) => (t.id === id ? { ...t, ...updatedPayload, updatedAt: new Date().toISOString() } : t))
    );
  };

  const handleDeleteTransaction = (id: string) => {
    const target = transactions.find((t) => t.id === id);
    if (!target) return;

    updateTransactionsState((prev) => prev.filter((t) => t.id !== id));

    if (undoTimeoutRef.current) clearTimeout(undoTimeoutRef.current);
    setUndoToast({
      message: `Deleted "${target.description}" (${formatCurrency(target.amount, target.currency || profile.currency)})`,
      tx: target,
    });

    undoTimeoutRef.current = setTimeout(() => {
      setUndoToast(null);
    }, 6000);
  };

  const handleUndoDelete = () => {
    if (!undoToast) return;
    const restoredTx = undoToast.tx;
    updateTransactionsState((prev) => (prev.some((t) => t.id === restoredTx.id) ? prev : [restoredTx, ...prev]));
    setUndoToast(null);
    if (undoTimeoutRef.current) clearTimeout(undoTimeoutRef.current);
  };

  // Custom Category Operators
  const handleAddCustomCategory = (name: string, type: 'income' | 'expense') => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const newCategory: Category = {
      id: `cat_custom_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      name: trimmed,
      type,
      color: type === 'income' ? '#059669' : '#e11d48',
      icon: type === 'income' ? 'Coins' : 'Tag',
      isCustom: true,
    };
    updateCategoriesState((prev) => {
      if (prev.some((c) => c.name.toLowerCase() === trimmed.toLowerCase() && c.type === type)) {
        return prev;
      }
      return [...prev, newCategory];
    });
  };

  const handleDeleteCustomCategory = (id: string) => {
    const targetCat = categories.find((c) => c.id === id);
    if (!targetCat) return;
    const fallbackName = targetCat.type === 'income' ? 'Miscellaneous Income' : 'Other Expenses';

    updateCategoriesState((prev) => prev.filter((c) => c.id !== id));
    updateTransactionsState((prev) =>
      prev.map((t) =>
        t.type === targetCat.type && t.category === targetCat.name ? { ...t, category: fallbackName } : t
      )
    );
  };

  // Recurring Bills operators
  const handleSaveRecurringBill = (bill: RecurringBill) => {
    updateRecurringBillsState((prev) => {
      const exists = prev.some((b) => b.id === bill.id);
      return exists ? prev.map((b) => (b.id === bill.id ? bill : b)) : [bill, ...prev];
    });
  };

  const handleDeleteRecurringBill = (id: string) => {
    updateRecurringBillsState((prev) => prev.filter((b) => b.id !== id));
  };

  const handleMarkBillPaid = (bill: RecurringBill) => {
    const { updatedBill, newTransaction } = processBillPayment(bill, undefined, profile.currency || 'INR');
    handleAddTransaction(newTransaction);
    handleSaveRecurringBill(updatedBill);
  };

  // Restore entire backup (strictly preserves current verified subscription entitlement)
  const handleRestoreData = (
    restoredTxs: Transaction[],
    restoredCats?: Category[],
    restoredProf?: UserProfile,
    restoredBills?: RecurringBill[],
    restoredClients?: Client[],
    restoredInvoices?: InvoiceRecord[]
  ) => {
    if (restoredTxs) updateTransactionsState(restoredTxs);
    if (restoredCats && restoredCats.length > 0) updateCategoriesState(restoredCats);
    if (restoredProf) {
      handleUpdateProfile(sanitizeRestoredProfile(restoredProf, profileRef.current));
    }
    if (restoredBills) updateRecurringBillsState(restoredBills);
    if (restoredClients) updateClientsState(restoredClients);
    if (restoredInvoices) updateInvoicesState(restoredInvoices);
  };

  // CSV ingest
  const handleImportTransactions = (imported: Omit<Transaction, 'id'>[]) => {
    handleAddTransactions(imported);
  };

  // Dev-only demo loader (never exposed in production builds)
  const handleResetToDemo = import.meta.env.DEV
    ? () => {
        const demo = getStarterTransactions();
        const demoProfile = sanitizeRestoredProfile({ ...DEFAULT_PROFILE, onboarded: true }, profileRef.current);
        updateTransactionsState(demo);
        updateCategoriesState(DEFAULT_CATEGORIES);
        handleUpdateProfile(demoProfile);
        setActiveTab('dashboard');
      }
    : undefined;

  const handleClearAll = () => {
    updateTransactionsState([]);
    updateCategoriesState(DEFAULT_CATEGORIES.filter((c) => !c.isCustom));
    handleUpdateProfile(sanitizeRestoredProfile({ ...DEFAULT_PROFILE, onboarded: true }, profileRef.current));
    setActiveTab('dashboard');
  };

  const handleResetApplication = async (alsoResetAuth: boolean = false) => {
    const currentBizList = businessesList;
    const preservedSubProfile: UserProfile = {
      ...sanitizeRestoredProfile({ ...DEFAULT_PROFILE }, profileRef.current),
      onboarded: false,
      appLockEnabled: alsoResetAuth ? false : profileRef.current.appLockEnabled,
    };

    for (const b of currentBizList) {
      if (b.id !== 'default') {
        await deleteBusinessWorkspaceData(b.id);
        try {
          localStorage.removeItem(`finance_app_transactions_${b.id}`);
          localStorage.removeItem(`finance_app_categories_${b.id}`);
          localStorage.removeItem(`finance_app_profile_${b.id}`);
          localStorage.removeItem(`finance_app_clients_${b.id}`);
          localStorage.removeItem(`finance_app_recurring_bills_${b.id}`);
          localStorage.removeItem(`finance_app_invoices_${b.id}`);
        } catch {
          // Ignore
        }
      }
    }

    activeBusinessIdRef.current = 'default';
    setActiveBusinessId('default');
    setTransactions([]);
    setCategories(DEFAULT_CATEGORIES);
    setRecurringBills([]);
    setClients([]);
    setInvoices([]);
    setRecentSearches([]);

    await Promise.all([
      persistTransactions([], 'default'),
      persistCategories(DEFAULT_CATEGORIES, 'default'),
      persistRecurringBills([], 'default'),
      persistClients([], 'default'),
      persistInvoices([], 'default'),
      clearAllReceiptImages(),
    ]);

    try {
      localStorage.removeItem('bet_recent_searches');
      localStorage.removeItem('finance_app_pre_restore_safety_snapshot');
      localStorage.removeItem('finance_app_last_backup');
      localStorage.setItem('finance_app_active_business_id', 'default');
      const resetBizList = [{ id: 'default', name: DEFAULT_PROFILE.businessName }];
      setBusinessesList(resetBizList);
      localStorage.setItem('finance_app_businesses_list', JSON.stringify(resetBizList));
    } catch {
      // Ignore
    }

    if (alsoResetAuth) {
      resetAuthData();
      setIsAuthenticated(true);
    }

    handleUpdateProfile(preservedSubProfile);
    setActiveTab('dashboard');
  };

  // Quick Add action
  const handleQuickAdd = (type: 'income' | 'expense') => {
    setAutoOpenClient(null);
    setAutoOpenFormType(type);
    setActiveTab(type === 'income' ? 'income' : 'expenses');
  };

  const NAV_ITEMS = [
    { id: 'dashboard', label: 'Dashboard', icon: Layers },
    { id: 'expenses', label: 'Expenses', icon: TrendingDown },
    { id: 'income', label: 'Income', icon: TrendingUp },
    { id: 'clients', label: 'Clients', icon: Users },
    { id: 'statements', label: 'Statements', icon: FileSpreadsheet },
    { id: 'reports', label: 'Reports', icon: FileText },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'backup', label: 'Backup & Restore', icon: Database },
    { id: 'subscription', label: 'My Subscription', icon: Sparkles },
    { id: 'settings', label: 'Settings & Categories', icon: Settings },
  ];

  const ActiveIcon = NAV_ITEMS.find((n) => n.id === activeTab)?.icon || Layers;

  // Dynamic quick search suggestions derived from actual workspace records
  const searchSuggestions = useMemo(() => {
    const dynamic = new Set<string>();
    for (const c of clients.slice(0, 2)) {
      if (c.name) dynamic.add(c.name);
    }
    for (const cat of categories) {
      if (dynamic.size >= 4) break;
      if (cat.name) dynamic.add(cat.name);
    }
    return Array.from(dynamic).slice(0, 4);
  }, [clients, categories]);

  // Publicly accessible legal pages (/privacy and /terms) without requiring login or onboarding
  if (publicLegalView === 'privacy') {
    return (
      <PrivacyPolicyView
        isPublicStandalone={true}
        backLabel={isAuthenticated ? 'Return to App' : 'Back to Sign In'}
        onBack={closePublicLegalPage}
      />
    );
  }

  if (publicLegalView === 'terms') {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-4 py-8 sm:px-6 lg:px-8">
        <TermsOfServiceView onBack={closePublicLegalPage} />
      </div>
    );
  }

  // Wait for durable hydration before evaluating Pro App Lock gate (prevents flash or false lockout on expiry)
  if (!isDataLoaded) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center text-slate-500 dark:text-slate-400 text-xs font-semibold">
        <div className="flex items-center gap-2.5">
          <RefreshCw className="w-4 h-4 animate-spin text-blue-600" />
          <span>Loading your local ledger...</span>
        </div>
      </div>
    );
  }

  // Enforce 6-digit PIN App Lock ONLY for active Pro subscribers with App Lock enabled & configured.
  // Expired or Free users are never locked out of their financial records.
  const shouldEnforceAppLock =
    isPremium && profile.appLockEnabled !== false && Boolean(getAuthRecord()) && !isAuthenticated;

  if (shouldEnforceAppLock) {
    return (
      <AuthScreen
        onAuthenticated={handleAuthenticated}
        initialUserName={profile.ownerName && profile.ownerName !== 'Business Owner' ? profile.ownerName : ''}
        onOpenPrivacy={() => openPublicLegalPage('privacy')}
        onOpenTerms={() => openPublicLegalPage('terms')}
        onFactoryResetWorkspace={() => {
          handleResetApplication(true);
        }}
      />
    );
  }

  if (profile && profile.onboarded === false && isDataLoaded) {
    return (
      <OnboardingWizard
        onOpenPrivacy={() => openPublicLegalPage('privacy')}
        onComplete={(newProfile) => {
          const sanitized = sanitizeRestoredProfile(newProfile, profileRef.current);
          handleUpdateProfile(sanitized);
          if (businessesList.length === 0) {
            const defaultCompanyList = [{ id: 'default', name: newProfile.businessName || 'Business Workspace' }];
            setBusinessesList(defaultCompanyList);
            localStorage.setItem('finance_app_businesses_list', JSON.stringify(defaultCompanyList));
          }
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 font-sans flex text-slate-900 dark:text-slate-100 transition-colors duration-200 overflow-x-hidden">
      
      {/* SIDEBAR NAVIGATION - DESKTOP RAIL */}
      <aside className="hidden lg:flex flex-col w-64 bg-[#0F172A] border-r border-slate-800 shrink-0 select-none">
        
        {/* Sidebar Upper Logo */}
        <div className="p-6 flex flex-col bg-[#0F172A]">
          <div className="flex items-center gap-3">
            <img 
              src="/app-icon.png" 
              alt="Business Expense Tracker" 
              className="w-9 h-9 rounded-xl object-contain shadow-md shrink-0 border border-slate-700/60 bg-blue-600/10" 
            />
            <span className="text-lg font-bold text-white tracking-tight">Business Expense Tracker</span>
          </div>
          <p className="text-[10px] uppercase tracking-widest text-slate-400 mt-1.5 font-semibold">Financial Management</p>
        </div>

        {/* Sidebar Nav Links */}
        <nav className="flex-1 px-4 py-6 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const IconComponent = item.icon;
            const isSelected = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-lg text-xs font-semibold tracking-wide transition-all pointer-events-auto ${
                  isSelected
                    ? 'bg-blue-600/10 text-blue-400 border border-blue-600/20'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200 border border-transparent'
                }`}
              >
                <IconComponent className="w-4 h-4 shrink-0 text-current" />
                <span className="flex-1 text-left">{item.label}</span>
                {!isPremium && (item.id === 'statements' || item.id === 'analytics') && (
                  <span className="text-[8px] font-black uppercase tracking-wider px-1.5 py-0.2 rounded bg-blue-500/20 text-blue-400 border border-blue-500/30">
                    PRO
                  </span>
                )}
                {!isPremium && item.id === 'subscription' && (
                  <span className="text-[8px] font-black uppercase tracking-wider px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-400 border border-amber-500/30">
                    UPGRADE
                  </span>
                )}
              </button>
            );
          })}
          
          {/* Pro License / Expiry Notice */}
          {(() => {
            const isExpired = daysUntilExpiry !== null && daysUntilExpiry < 0;
            const isExpiringSoon = daysUntilExpiry !== null && daysUntilExpiry <= 7;
            const showSidebarBilling = isExpiringSoon || isExpired;

            if (!showSidebarBilling) return null;

            return (
              <div className="mt-6 pt-6 border-t border-slate-800">
                <button
                  onClick={() => handleUpgradeTrigger(isExpired ? 'Subscription expired.' : 'Renew subscription.')}
                  className="w-full flex items-center space-x-3 px-3 py-3 rounded-xl text-xs font-bold bg-amber-500/10 text-amber-400 border border-amber-500/20 hover:bg-amber-500/20 transition-colors pointer-events-auto"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>Renew Subscription</span>
                </button>
              </div>
            );
          })()}
        </nav>

        {/* Business summary label footer */}
        <div className="p-4 border-t border-slate-800 bg-[#0c1222] text-[10px] text-slate-400 flex flex-col space-y-1.5">
          <div className="flex items-center justify-between text-slate-300 font-semibold">
            <span className="truncate max-w-[120px]">{profile.businessName}</span>
            <span className="font-mono text-[9px] uppercase bg-slate-800 px-1 py-0.2 rounded font-bold text-slate-300">
              {profile.currency}
            </span>
          </div>
          <span className="text-[9.5px] text-slate-500">
            {profile.ownerName ? `Owner: ${profile.ownerName}` : 'Local Workspace'}
          </span>
          {isPremium ? (
            <div className="flex items-center space-x-1 font-mono text-[9px] text-blue-400 font-bold">
              <span>★ Pro {profile.subscriptionInterval === 'year' || (profile.subscriptionPlan || '').toLowerCase() === 'pro_yearly' ? 'Yearly' : 'Monthly'}</span>
            </div>
          ) : (
            <div className="flex items-center space-x-1 font-mono text-[9px] text-emerald-500 font-bold">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
              <span>Local Storage (On-Device)</span>
            </div>
          )}
        </div>
      </aside>

      {/* MOBILE DRAWER NAVIGATION */}
      <AnimatePresence>
        {sidebarOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSidebarOpen(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            />
            <motion.aside
              initial={{ x: -280 }}
              animate={{ x: 0 }}
              exit={{ x: -280 }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className="relative w-72 max-w-[85vw] bg-[#0F172A] border-r border-slate-800 flex flex-col z-10 select-none shadow-2xl h-full"
            >
              <div className="p-5 flex items-center justify-between border-b border-slate-800">
                <div className="flex items-center gap-3">
                  <img 
                    src="/app-icon.png" 
                    alt="Business Expense Tracker" 
                    className="w-9 h-9 rounded-xl object-contain shadow-md shrink-0 border border-slate-700/60 bg-blue-600/10" 
                  />
                  <div>
                    <span className="text-base font-bold text-white tracking-tight block">Business Expense</span>
                    <span className="text-[10px] uppercase tracking-widest text-slate-400 font-semibold block">Tracker</span>
                  </div>
                </div>
                <button
                  onClick={() => setSidebarOpen(false)}
                  aria-label="Close navigation menu"
                  className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <nav className="flex-1 px-4 py-4 space-y-1 overflow-y-auto">
                {NAV_ITEMS.map((item) => {
                  const IconComponent = item.icon;
                  const isSelected = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        setActiveTab(item.id);
                        setSidebarOpen(false);
                      }}
                      className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-lg text-xs font-semibold tracking-wide transition-all pointer-events-auto ${
                        isSelected
                          ? 'bg-blue-600/20 text-blue-400 border border-blue-600/30'
                          : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200 border border-transparent'
                      }`}
                    >
                      <IconComponent className="w-4 h-4 shrink-0 text-current" />
                      <span className="flex-1 text-left">{item.label}</span>
                      {!isPremium && (item.id === 'statements' || item.id === 'analytics') && (
                        <span className="text-[8px] font-black uppercase tracking-wider px-1.5 py-0.2 rounded bg-blue-500/20 text-blue-400 border border-blue-500/30">
                          PRO
                        </span>
                      )}
                      {!isPremium && item.id === 'subscription' && (
                        <span className="text-[8px] font-black uppercase tracking-wider px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-400 border border-amber-500/30">
                          UPGRADE
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>

              <div className="p-4 border-t border-slate-800 bg-[#0c1222] text-[10px] text-slate-400">
                <div className="flex items-center justify-between font-semibold text-slate-300 mb-1">
                  <span className="truncate max-w-[140px]">{profile.businessName}</span>
                  <span className="font-mono text-[9px] uppercase bg-slate-800 px-1 py-0.5 rounded font-bold text-slate-300">
                    {profile.currency}
                  </span>
                </div>
                <span className="text-[9.5px] text-slate-500 block">
                  {profile.ownerName ? `Owner: ${profile.ownerName}` : 'Local Workspace'}
                </span>
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Chassis */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        
        {/* Top Header Rail */}
        <header className="h-16 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 md:px-8 flex items-center justify-between shrink-0 select-none">
          <div className="flex items-center space-x-3">
            <button
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="lg:hidden p-2 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 rounded-lg pointer-events-auto"
            >
              {sidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>

            <div className="flex items-center space-x-2">
              <ActiveIcon className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              <span className="font-bold text-sm tracking-tight text-slate-800 dark:text-slate-100 uppercase">
                {NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'Overview'}
              </span>
            </div>

            {/* Current Plan Identification Badge */}
            {isPremium ? (
              <button
                type="button"
                onClick={() => setActiveTab('subscription')}
                className="hidden sm:flex items-center space-x-1 px-2.5 py-0.5 rounded-lg text-[9.5px] font-black tracking-wider uppercase bg-blue-500/10 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 border border-blue-500/30 cursor-pointer hover:bg-blue-500/25 transition-all shadow-xs pointer-events-auto"
                title="Verified Pro Plan - Click to manage subscription"
              >
                <Sparkles className="w-2.5 h-2.5 text-blue-500 shrink-0" />
                <span>PRO PLAN</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleUpgradeTrigger('Upgrade to Pro for unlimited records, account statement PDFs, and advanced analytics.')}
                className="hidden sm:flex items-center space-x-1.5 px-2.5 py-0.5 rounded-lg text-[9.5px] font-bold tracking-wider uppercase bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700 cursor-pointer hover:border-blue-400/50 hover:text-blue-500 transition-all shadow-xs pointer-events-auto"
                title="Free Starter Plan - Click to view Pro plans"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-slate-500 shrink-0" />
                <span>FREE PLAN</span>
              </button>
            )}
          </div>

          {/* Global Real-Time Search Bar */}
          <div ref={searchContainerRef} className="relative flex-1 max-w-xs sm:max-w-sm md:max-w-md lg:max-w-lg mx-2 sm:mx-4">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={globalSearchQuery}
                onChange={(e) => {
                  setGlobalSearchQuery(e.target.value);
                  setIsSearchOpen(true);
                }}
                onFocus={() => {
                  setIsSearchOpen(true);
                }}
                onClick={() => {
                  setIsSearchOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && globalSearchQuery.trim()) {
                    addRecentSearch(globalSearchQuery);
                  }
                }}
                placeholder="Search description, client, category..."
                className="w-full pl-9 pr-14 py-1.5 text-xs bg-slate-100/90 hover:bg-slate-100 dark:bg-slate-800/90 dark:hover:bg-slate-800 focus:bg-white dark:focus:bg-slate-900 border border-slate-200 dark:border-slate-700/80 focus:border-blue-500 dark:focus:border-blue-400 rounded-xl outline-none text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 transition-all shadow-2xs pointer-events-auto"
              />
              <div className="absolute right-2.5 flex items-center gap-1">
                {globalSearchQuery ? (
                  <button
                    type="button"
                    onClick={() => {
                      setGlobalSearchQuery('');
                      setIsSearchOpen(true);
                      searchInputRef.current?.focus();
                    }}
                    className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-md transition-colors pointer-events-auto"
                    title="Clear search"
                  >
                    <X className="w-3 h-3" />
                  </button>
                ) : (
                  <kbd className="hidden md:inline-flex items-center text-[9px] font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-700/70 text-slate-500 dark:text-slate-400 select-none border border-slate-300/60 dark:border-slate-600/60">
                    ⌘K
                  </kbd>
                )}
              </div>
            </div>

            {/* Real-Time Interactive Search Dropdown */}
            {isSearchOpen && (
              <div className="absolute top-full left-0 right-0 mt-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl py-2 z-50 animate-fadeIn overflow-hidden">
                {globalSearchQuery.trim().length > 0 ? (
                  <>
                    <div className="px-3.5 py-1.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        {searchResults.length === 0
                          ? 'No transactions found'
                          : `Found ${searchResults.length} transaction${searchResults.length === 1 ? '' : 's'}`}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono">
                        Matching description, client, or category
                      </span>
                    </div>

                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60">
                      {searchResults.slice(0, 8).map((tx) => {
                        const isIncome = tx.type === 'income';
                        return (
                          <div
                            key={tx.id}
                            onClick={() => {
                              addRecentSearch(globalSearchQuery);
                              if (isIncome) {
                                setActiveTab('income');
                              } else {
                                setActiveTab('expenses');
                              }
                              setIsSearchOpen(false);
                            }}
                            className="px-3.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer flex items-center justify-between gap-3 text-xs transition-colors pointer-events-auto"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div
                                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-xs font-bold ${
                                  isIncome
                                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                    : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {isIncome ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                              </div>
                              <div className="min-w-0">
                                <span className="font-semibold text-slate-800 dark:text-slate-100 truncate block">
                                  {tx.description}
                                </span>
                                <div className="flex items-center gap-2 text-[10.5px] text-slate-400 dark:text-slate-500 mt-0.5">
                                  <span className="truncate">{tx.category}</span>
                                  {tx.clientName && (
                                    <>
                                      <span>•</span>
                                      <span className="text-blue-600 dark:text-blue-400 truncate">
                                        {tx.clientName}
                                      </span>
                                    </>
                                  )}
                                  <span>•</span>
                                  <span>{tx.date}</span>
                                </div>
                              </div>
                            </div>

                            <div className="text-right shrink-0">
                              <span
                                className={`font-mono font-bold text-xs ${
                                  isIncome ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {isIncome ? '+' : '-'}{formatCurrency(tx.amount, tx.currency || profile.currency)}
                              </span>
                            </div>
                          </div>
                        );
                      })}

                      {searchResults.length === 0 && (
                        <div className="p-6 text-center text-xs text-slate-400 dark:text-slate-500 space-y-1">
                          <p className="font-semibold text-slate-600 dark:text-slate-300">
                            No transactions match "{globalSearchQuery}"
                          </p>
                          <p className="text-[11px]">
                            Check the spelling or try searching by category or client name.
                          </p>
                        </div>
                      )}
                    </div>

                    {searchResults.length > 0 && (
                      <div className="p-2 bg-slate-50 dark:bg-slate-800/40 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px]">
                        <div className="flex items-center gap-1.5">
                          {searchExpenseMatches.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                addRecentSearch(globalSearchQuery);
                                setActiveTab('expenses');
                                setIsSearchOpen(false);
                              }}
                              className="px-2 py-0.5 rounded-md hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition-colors pointer-events-auto font-medium"
                            >
                              View in Expenses ({searchExpenseMatches.length})
                            </button>
                          )}
                          {searchIncomeMatches.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                addRecentSearch(globalSearchQuery);
                                setActiveTab('income');
                                setIsSearchOpen(false);
                              }}
                              className="px-2 py-0.5 rounded-md hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition-colors pointer-events-auto font-medium"
                            >
                              View in Income ({searchIncomeMatches.length})
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setGlobalSearchQuery('');
                            setIsSearchOpen(true);
                            searchInputRef.current?.focus();
                          }}
                          className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors pointer-events-auto px-1.5 py-0.5"
                        >
                          Clear
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  /* Recent Searches Section (Shown when search input is focused but empty) */
                  <div className="space-y-1">
                    <div className="px-3.5 py-1.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px]">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                        <History className="w-3.5 h-3.5 text-slate-400" />
                        <span>Recent Searches</span>
                      </div>
                      {recentSearches.length > 0 && (
                        <button
                          type="button"
                          onClick={handleClearAllRecentSearches}
                          className="text-[10.5px] text-slate-400 hover:text-rose-500 dark:hover:text-rose-400 transition-colors pointer-events-auto"
                        >
                          Clear all
                        </button>
                      )}
                    </div>

                    {recentSearches.length > 0 ? (
                      <div className="py-1">
                        {recentSearches.slice(0, 5).map((term) => (
                          <div
                            key={term}
                            onClick={() => {
                              setGlobalSearchQuery(term);
                              addRecentSearch(term);
                              setIsSearchOpen(true);
                              searchInputRef.current?.focus();
                            }}
                            className="group px-3.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer flex items-center justify-between text-xs transition-colors pointer-events-auto"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <Clock className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-500 transition-colors shrink-0" />
                              <span className="truncate font-medium text-slate-700 dark:text-slate-200 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                                {term}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => handleRemoveRecentSearch(term, e)}
                              title="Remove from recent searches"
                              className="p-1 text-slate-400 hover:text-rose-500 dark:hover:text-rose-400 rounded transition-colors opacity-60 group-hover:opacity-100"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="p-4 text-center text-xs text-slate-400 dark:text-slate-500 space-y-1">
                        <p className="font-semibold text-slate-600 dark:text-slate-300">No recent searches</p>
                        <p className="text-[11px]">Type to search transactions by description, client, or category.</p>
                      </div>
                    )}

                    {/* Suggested Quick Searches / Helper Info */}
                    <div className="px-3.5 pt-2 pb-1.5 bg-slate-50/70 dark:bg-slate-800/30 border-t border-slate-100 dark:border-slate-800">
                      <div className="flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500 mb-1.5">
                        <span>Quick suggestions</span>
                        <span className="font-mono">⌘K / Esc</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {searchSuggestions.length > 0 ? (
                          searchSuggestions.map((suggestion) => (
                            <button
                              key={suggestion}
                              type="button"
                              onClick={() => {
                                setGlobalSearchQuery(suggestion);
                                addRecentSearch(suggestion);
                                setIsSearchOpen(true);
                                searchInputRef.current?.focus();
                              }}
                              className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-blue-400 dark:hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 text-[10.5px] text-slate-600 dark:text-slate-300 transition-colors pointer-events-auto"
                            >
                              {suggestion}
                            </button>
                          ))
                        ) : (
                          <span className="text-[10.5px] text-slate-400 dark:text-slate-500">
                            Add categories or clients to see quick suggestions.
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center space-x-2 lg:space-x-3 shrink-0">
            {/* Local Storage Indicator */}
            <div className="hidden xl:flex items-center space-x-1.5 px-2.5 py-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-[10px] font-semibold text-slate-600 dark:text-slate-300 border border-slate-200/60 dark:border-slate-700/60 whitespace-nowrap" title="Financial records are stored locally on your device in IndexedDB. Export regular backups for safekeeping.">
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
              <span>Local Storage</span>
            </div>

            {/* Clock */}
            <div className="hidden 2xl:flex items-center space-x-1.5 text-xs font-mono text-slate-400 dark:text-slate-500 whitespace-nowrap">
              <Clock className="w-3.5 h-3.5" />
              <span>
                {systemTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>

            {/* Quick Actions */}
            <button
              onClick={() => handleQuickAdd('income')}
              className="hidden sm:flex items-center space-x-1 px-2.5 lg:px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold pointer-events-auto shadow-sm transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Income</span>
            </button>

            <button
              onClick={() => handleQuickAdd('expense')}
              className="hidden sm:flex items-center space-x-1 px-2.5 lg:px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold pointer-events-auto shadow-sm transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Expense</span>
            </button>

            <button
              onClick={() => setInvoiceModalOpen(true)}
              className="hidden lg:flex items-center space-x-1 px-2.5 lg:px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold pointer-events-auto shadow-sm transition-colors whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span>Invoices</span>
            </button>

            {/* Lock Workspace Header Button (Pro App Lock feature) */}
            <button
              onClick={handleLockApp}
              className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 text-xs font-semibold transition-colors pointer-events-auto cursor-pointer whitespace-nowrap"
              title={isPremium ? 'Lock workspace with 6-digit PIN' : 'App Lock (Pro feature)'}
              aria-label={isPremium ? 'Lock workspace' : 'App Lock (Pro feature)'}
            >
              <Lock className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
              <span className="hidden md:inline">Lock</span>
            </button>

            {/* User Profile dropdown */}
            <div className="relative">
              <button
                onClick={() => setProfileMenuOpen(!profileMenuOpen)}
                className="flex items-center space-x-2 p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors pointer-events-auto text-left"
                aria-label="Open workspace menu"
              >
                <div className="text-right hidden sm:block max-w-[140px]">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200 block leading-tight truncate">
                    {profile.businessName}
                  </span>
                  <span className="text-[9px] text-slate-400 block font-mono truncate">
                    {profile.ownerName ? profile.ownerName.split(' ')[0] : 'Workspace'} {isPremium && '★'}
                  </span>
                </div>
                <div className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center font-bold text-xs text-blue-600 dark:text-blue-400 border border-slate-200 dark:border-slate-700 shrink-0">
                  {(profile.ownerName || profile.businessName || 'B').charAt(0).toUpperCase()}
                </div>
              </button>

              {profileMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl py-2 z-50 animate-fadeIn">
                  <div className="px-4 py-2 border-b border-slate-100 dark:border-slate-800">
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">{profile.businessName}</p>
                    {profile.ownerName && <p className="text-[10px] text-slate-500 truncate">{profile.ownerName}</p>}
                    <span className={`inline-block mt-1 text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded ${
                      isPremium 
                        ? 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/30' 
                        : 'text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800'
                    }`}>
                      {isPremium ? ((profile.subscriptionPlan || '').toLowerCase() === 'pro_yearly' ? 'Pro Yearly' : 'Pro Monthly') : 'Free Plan'}
                    </span>
                  </div>
                  {[
                    { label: 'Profile & Settings', id: 'settings' },
                    { label: 'Account & Monthly Statements', id: 'statements' },
                    { label: 'Subscription & Plans', id: 'subscription' },
                    { label: 'Backup & Restore', id: 'backup' },
                    { label: 'Privacy Policy', id: 'privacy', href: '/privacy-policy' },
                    { label: 'Terms of Service', id: 'terms' },
                    { label: 'About App', id: 'about' },
                  ].map((item) =>
                    item.href ? (
                      <a
                        key={item.label}
                        href={item.href}
                        onClick={() => setProfileMenuOpen(false)}
                        className="block w-full text-left px-4 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 pointer-events-auto transition-colors"
                      >
                        {item.label}
                      </a>
                    ) : (
                      <button
                        key={item.label}
                        onClick={() => {
                          handleNavigateTab(item.id);
                          setProfileMenuOpen(false);
                        }}
                        className="w-full text-left px-4 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 pointer-events-auto transition-colors"
                      >
                        {item.label}
                      </button>
                    )
                  )}
                  <div className="pt-1 mt-1 border-t border-slate-100 dark:border-slate-800">
                    <button
                      onClick={handleLockApp}
                      className="w-full text-left px-4 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 pointer-events-auto transition-colors flex items-center space-x-2"
                    >
                      <Lock className="w-3.5 h-3.5 text-rose-500" />
                      <span>{isPremium ? 'Lock Workspace' : 'App Lock (Pro)'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Viewport Router Body */}
        <main className="flex-1 p-4 md:p-8 overflow-y-auto max-w-7xl w-full mx-auto relative">

          {/* Local Storage Persistence Warning Banner */}
          {storageWarning && (
            <div className="mb-4 p-4 rounded-2xl border bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3 text-xs font-medium shadow-sm">
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>{storageWarning}</span>
              </div>
              <button
                type="button"
                onClick={() => setStorageWarning(null)}
                aria-label="Dismiss storage warning"
                className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-amber-700 dark:text-amber-300 transition-colors pointer-events-auto shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Real-time Billing Notification Banner */}
          {billingNotification && (
            <div className={`mb-6 p-4 rounded-2xl border flex items-center justify-between text-xs font-medium shadow-sm transition-all ${
              billingNotification.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : billingNotification.type === 'error'
                ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                : 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200'
            }`}>
              <div className="flex items-center gap-2.5">
                {billingNotification.type === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />}
                {billingNotification.type === 'error' && <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />}
                {billingNotification.type === 'info' && <RefreshCw className="w-4 h-4 shrink-0 text-blue-600 animate-spin" />}
                <span>{billingNotification.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setBillingNotification(null)}
                aria-label="Dismiss billing notification"
                className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors pointer-events-auto"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.16 }}
            >
              {activeTab === 'dashboard' && (
                <DashboardView
                  transactions={transactions}
                  recurringBills={recurringBills}
                  profile={profile}
                  onNavigate={setActiveTab}
                  onQuickAdd={handleQuickAdd}
                  onOpenBatchReceipts={() => {
                    if (!isPremium) {
                      handleUpgradeTrigger('Unlock multi-document Batch Receipt OCR parsing with Pro.');
                    } else {
                      setBatchReceiptsOpen(true);
                    }
                  }}
                  onOpenRecurringBills={() => {
                    if (!isPremium) {
                      handleUpgradeTrigger('Unlock automated recurring bills & cash-flow forecasting with Pro.');
                    } else {
                      setRecurringBillsOpen(true);
                    }
                  }}
                  onMarkBillPaid={handleMarkBillPaid}
                  onOpenInvoices={() => setInvoiceModalOpen(true)}
                  onResetToDemo={handleResetToDemo}
                  onClearAll={handleClearAll}
                />
              )}

              {activeTab === 'expenses' && (
                <ExpensesView
                  transactions={transactions}
                  categories={categories}
                  profile={profile}
                  clients={clients}
                  autoOpenForm={autoOpenFormType === 'expense'}
                  initialClient={autoOpenFormType === 'expense' ? autoOpenClient : null}
                  onAutoOpenHandled={() => {
                    setAutoOpenFormType('none');
                    setAutoOpenClient(null);
                  }}
                  onAddTransaction={handleAddTransaction}
                  onEditTransaction={handleEditTransaction}
                  onDeleteTransaction={handleDeleteTransaction}
                  onAddCustomCategory={handleAddCustomCategory}
                  onAddClient={handleSaveClient}
                  isPremium={isPremium}
                  onUpgradeTrigger={handleUpgradeTrigger}
                  globalSearchQuery={globalSearchQuery}
                />
              )}

              {activeTab === 'income' && (
                <IncomeView
                  transactions={transactions}
                  categories={categories}
                  profile={profile}
                  clients={clients}
                  autoOpenForm={autoOpenFormType === 'income'}
                  initialClient={autoOpenFormType === 'income' ? autoOpenClient : null}
                  onAutoOpenHandled={() => {
                    setAutoOpenFormType('none');
                    setAutoOpenClient(null);
                  }}
                  onAddTransaction={handleAddTransaction}
                  onEditTransaction={handleEditTransaction}
                  onDeleteTransaction={handleDeleteTransaction}
                  onAddCustomCategory={handleAddCustomCategory}
                  onAddClient={handleSaveClient}
                  isPremium={isPremium}
                  onUpgradeTrigger={handleUpgradeTrigger}
                  globalSearchQuery={globalSearchQuery}
                />
              )}

              {activeTab === 'clients' && (
                <ClientsView
                  clients={clients}
                  transactions={transactions}
                  profile={profile}
                  onSaveClient={handleSaveClient}
                  onArchiveClient={handleArchiveClient}
                  onUnarchiveClient={handleUnarchiveClient}
                  isPremium={isPremium}
                  onUpgradeTrigger={handleUpgradeTrigger}
                  onNavigateToIncomeWithClient={(clientId, clientName) => {
                    setAutoOpenClient({ id: clientId, name: clientName });
                    setAutoOpenFormType('income');
                    setActiveTab('income');
                  }}
                  onNavigateToExpenseWithClient={(clientId, clientName) => {
                    setAutoOpenClient({ id: clientId, name: clientName });
                    setAutoOpenFormType('expense');
                    setActiveTab('expenses');
                  }}
                  onOpenInvoiceWithClient={(client) => {
                    setInvoiceInitialClient(client);
                    setInvoiceModalOpen(true);
                  }}
                  globalSearchQuery={globalSearchQuery}
                />
              )}

              {activeTab === 'statements' && (
                <StatementsView
                  transactions={transactions}
                  categories={categories}
                  profile={profile}
                  isPremium={isPremium}
                  onUpgradeTrigger={handleUpgradeTrigger}
                />
              )}

              {activeTab === 'reports' && (
                <ReportsView
                  transactions={transactions}
                  profile={profile}
                  isPremium={isPremium}
                  onUpgradeTrigger={handleUpgradeTrigger}
                  onNavigateTab={setActiveTab}
                />
              )}

              {activeTab === 'analytics' && (
                <AnalyticsView
                  transactions={transactions}
                  profile={profile}
                  isPremium={isPremium}
                  onUpgradeTrigger={handleUpgradeTrigger}
                />
              )}

              {activeTab === 'backup' && (
                <BackupRestoreView
                  transactions={transactions}
                  categories={categories}
                  profile={profile}
                  recurringBills={recurringBills}
                  clients={clients}
                  invoices={invoices}
                  onRestoreData={handleRestoreData}
                  onImportTransactions={handleImportTransactions}
                  onResetToDemo={import.meta.env.DEV ? handleResetToDemo : undefined}
                  onClearAll={handleClearAll}
                  onResetApplication={() => handleResetApplication(false)}
                  isPremium={isPremium}
                  onUpgradeTrigger={handleUpgradeTrigger}
                />
              )}

              {activeTab === 'settings' && (
                <SettingsView
                  profile={profile}
                  categories={categories}
                  isDark={isDark}
                  onUpdateProfile={handleUpdateProfile}
                  onAddCustomCategory={handleAddCustomCategory}
                  onDeleteCustomCategory={handleDeleteCustomCategory}
                  onToggleTheme={() => setIsDark(!isDark)}
                  isPremium={isPremium}
                  onUpgradeTrigger={handleUpgradeTrigger}
                  businessesList={businessesList}
                  activeBusinessId={activeBusinessId}
                  onSwitchBusiness={handleSwitchBusiness}
                  onCreateBusiness={handleCreateBusiness}
                  onDeleteBusiness={handleDeleteBusiness}
                  onNavigateTab={handleNavigateTab}
                />
              )}

              {activeTab === 'subscription' && (
                <SubscriptionView
                  profile={profile}
                  transactionsCount={transactions.length}
                  clientsCount={clients.filter((c) => !c.isArchived).length}
                  invoicesCount={invoiceCount}
                  recurringBillsCount={recurringBills.length}
                  onUpdateProfile={handleUpdateProfile}
                  onNavigateTab={handleNavigateTab}
                />
              )}

              {activeTab === 'privacy' && (
                <PrivacyPolicyView onBack={() => setActiveTab('settings')} />
              )}

              {activeTab === 'terms' && (
                <TermsOfServiceView onBack={() => setActiveTab('settings')} />
              )}

              {activeTab === 'about' && (
                <AboutView onBack={() => setActiveTab('settings')} onNavigate={handleNavigateTab} />
              )}

              {activeTab === 'help' && (
                <HelpSupportView onBack={() => setActiveTab('settings')} />
              )}
            </motion.div>
          </AnimatePresence>

          {/* Legal Disclosures & Help Footer */}
          <footer className="mt-12 pt-6 border-t border-slate-200 dark:border-slate-800 flex flex-col md:flex-row items-center justify-between text-[11px] text-slate-400 dark:text-slate-500 gap-4" id="pwa-store-footer">
            <div className="flex items-center gap-1">
              <span className="font-bold text-slate-500 dark:text-slate-400">Business Expense Tracker</span>
              <span>• Version 1.2.0 (Offline-First)</span>
            </div>
            
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
              <button onClick={() => setActiveTab('help')} className="hover:text-indigo-500 dark:hover:text-indigo-400 transition-colors pointer-events-auto">Help & Support</button>
              <span>•</span>
              <a href="/privacy-policy" className="hover:text-indigo-500 dark:hover:text-indigo-400 transition-colors pointer-events-auto">Privacy Policy</a>
              <span>•</span>
              <button onClick={() => setActiveTab('terms')} className="hover:text-indigo-500 dark:hover:text-indigo-400 transition-colors pointer-events-auto">Terms of Service</button>
              <span>•</span>
              <button onClick={() => setActiveTab('about')} className="hover:text-indigo-500 dark:hover:text-indigo-400 transition-colors pointer-events-auto">About App</button>
            </div>
          </footer>
        </main>
      </div>

      {/* Undo Notification Toast */}
      {undoToast && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white border border-slate-700 px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-3 animate-fadeIn">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-xs font-medium">{undoToast.message}</span>
          <button
            onClick={handleUndoDelete}
            className="px-2.5 py-1 bg-white text-slate-900 font-bold text-xs rounded-lg hover:bg-slate-100 flex items-center gap-1 pointer-events-auto transition-colors"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Undo</span>
          </button>
        </div>
      )}

      {/* Batch Receipt Ingest Modal */}
      <BatchReceiptModal
        isOpen={batchReceiptsOpen}
        onClose={() => setBatchReceiptsOpen(false)}
        categories={categories}
        profile={profile}
        existingTransactions={transactions}
        onCommitTransactions={(newTxs) => handleAddTransactions(newTxs)}
      />

      {/* Recurring Bills Modal */}
      <RecurringBillsModal
        isOpen={recurringBillsOpen}
        onClose={() => setRecurringBillsOpen(false)}
        recurringBills={recurringBills}
        categories={categories}
        profile={profile}
        onSaveBill={handleSaveRecurringBill}
        onDeleteBill={handleDeleteRecurringBill}
        onMarkAsPaid={handleMarkBillPaid}
        isPremium={isPremium}
        onUpgradeTrigger={handleUpgradeTrigger}
      />

      {/* Client Invoice & Estimate Generator Modal */}
      <InvoiceModal
        isOpen={invoiceModalOpen}
        onClose={() => {
          setInvoiceInitialClient(null);
          setInvoiceModalOpen(false);
        }}
        profile={profile}
        clients={clients}
        initialSelectedClient={invoiceInitialClient}
        onSaveClient={handleSaveClient}
        onSaveInvoice={handleSaveInvoice}
        onRecordIncome={(tx) => handleAddTransaction(tx)}
        isPremium={isPremium}
        invoiceCount={invoiceCount}
        onUpgradeTrigger={handleUpgradeTrigger}
      />

      {/* Upgrade Pro Modal */}
      <UpgradeModal
        isOpen={upgradeModalOpen}
        onClose={() => setUpgradeModalOpen(false)}
        profile={profile}
        onNavigateToSubscription={() => {
          setUpgradeModalOpen(false);
          setActiveTab('subscription');
        }}
        reasonMessage={upgradeReason}
        onSubscriptionUpdated={handleUpdateProfile}
      />
    </div>
  );
}
