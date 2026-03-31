/**
 * B2CLeadExtraction.tsx — EXTRACTEUR B2C SOCIO-DÉMOGRAPHIQUE
 * ─────────────────────────────────────────────────────────────────────────────
 * Page dédiée à l'extraction de particuliers (B2C) avec filtres
 * socio-démographiques avancés basés sur les données INSEE/DGFiP.
 *
 * Fonctionnalités :
 *  ✅ Recherche de particuliers par nom/prénom + localisation
 *  ✅ Filtres socio-démographiques : revenus, logement, âge, enfants
 *  ✅ Données INSEE/DGFiP : revenu médian, taux propriétaires, âge médian
 *  ✅ Extraction asynchrone avec barre de progression
 *  ✅ Tableau de résultats paginé avec sélection multiple
 *  ✅ Import direct dans le CRM (déduplication par téléphone)
 *  ✅ Export CSV
 *  ✅ Historique des extractions B2C
 *  ✅ Fiche socio-démo par commune (panel latéral)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useEffect } from 'react';
import { trpc } from '@/lib/trpc';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Checkbox } from '@/components/ui/checkbox';
import { Separator } from '@/components/ui/separator';
import {
  Users,
  Phone,
  Download,
  Loader2,
  Search,
  History,
  Home,
  Wallet,
  Baby,
  MapPin,
  Building2,
  TrendingUp,
  ChevronLeft,
  ChevronRight,
  PlusCircle,
  CheckCircle2,
  AlertCircle,
  BarChart3,
  Info,
  Filter,
  User,
  FileSpreadsheet,
} from 'lucide-react';
import { useCallStore } from '@/lib/callStore';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { B2CExportPanel } from '@/components/B2CExportPanel';

// ── Types & Schéma ────────────────────────────────────────────────────────────

interface B2CLead {
  _source: 'b2c';
  _externalId: string;
  name: string;
  address: string;
  city: string;
  postalCode?: string;
  country?: string;
  phone?: string;
  email?: string;
  category?: string;
  description?: string;
  isIndividual?: boolean;
  socioDemo?: {
    estimatedIncome?: string;
    housingType?: string;
    propertyStatus?: string;
    hasChildren?: boolean;
    communeInsee?: string;
    departement?: string;
    revenuMedianCommune?: number;
    tauxProprietaires?: number;
  };
}

const searchSchema = z.object({
  query: z.string().min(1, 'Entrez un nom ou prénom à rechercher'),
  location: z.string().min(1, 'Entrez une ville ou code postal'),
  maxResults: z.number().min(1).max(500).default(50),
  housingType: z.enum(['house', 'apartment', 'all']).default('all'),
  estimatedIncome: z.enum(['low', 'medium', 'high', 'very_high', 'all']).default('all'),
  hasChildren: z.boolean().default(false),
  propertyStatus: z.enum(['owner', 'tenant', 'all']).default('all'),
  ageRange: z.string().default('all'),
  departement: z.string().optional(),
});

// ── Libellés ──────────────────────────────────────────────────────────────────

const INCOME_LABELS: Record<string, string> = {
  all:       'Tous les revenus',
  low:       'Modeste (< 20 000 €/an)',
  medium:    'Intermédiaire (20 000 – 32 000 €/an)',
  high:      'Aisé (32 000 – 50 000 €/an)',
  very_high: 'Très aisé (> 50 000 €/an)',
};

const HOUSING_LABELS: Record<string, string> = {
  all:       'Tous types',
  house:     'Maison',
  apartment: 'Appartement',
};

const PROPERTY_LABELS: Record<string, string> = {
  all:    'Propriétaires & locataires',
  owner:  'Propriétaires',
  tenant: 'Locataires',
};

const AGE_LABELS: Record<string, string> = {
  all:   'Tous les âges',
  '18-25': '18 – 25 ans',
  '25-35': '25 – 35 ans',
  '35-50': '35 – 50 ans',
  '50-65': '50 – 65 ans',
  '65+':   '65 ans et plus',
};

const INCOME_COLOR: Record<string, string> = {
  low:       'bg-slate-100 text-slate-700',
  medium:    'bg-blue-100 text-blue-700',
  high:      'bg-emerald-100 text-emerald-700',
  very_high: 'bg-violet-100 text-violet-700',
};

// ── Composant principal ───────────────────────────────────────────────────────

export default function B2CLeadExtraction() {
  const [extractionId, setExtractionId]   = useState<number | null>(null);
  const [results, setResults]             = useState<B2CLead[]>([]);
  const [selected, setSelected]           = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab]         = useState('search');
  const [callingId, setCallingId]         = useState<string | null>(null);
  const [currentPage, setCurrentPage]     = useState(1);
  const [pageSize]                        = useState(50);
  const [totalPages, setTotalPages]       = useState(0);
  const [isPolling, setIsPolling]         = useState(false);
  const [communeStats, setCommuneStats]   = useState<any>(null);

  const utils    = trpc.useUtils();
  const callStore = useCallStore();

  // ── Queries & Mutations ───────────────────────────────────────────────────

  const { data: history } = trpc.b2cLeadExtraction.history.useQuery({ limit: 10 });

  const searchMutation = trpc.b2cLeadExtraction.search.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        setExtractionId(data.extractionId);
        setCurrentPage(1);
        setResults([]);
        setActiveTab('results');
        setIsPolling(true);
        toast.success(`Extraction B2C lancée (ID: ${data.extractionId})`);
      }
    },
    onError: (err) => toast.error(err.message),
  });

  const getResultsMutation = trpc.b2cLeadExtraction.getResults.useQuery(
    { extractionId: extractionId || 0, page: currentPage, pageSize },
    { enabled: false }
  );

  const getStatusQuery = trpc.b2cLeadExtraction.getStatus.useQuery(
    { extractionId: extractionId || 0 },
    { enabled: !!extractionId && isPolling, refetchInterval: 2000 }
  );

  const importMutation = trpc.b2cLeadExtraction.importProspects.useMutation({
    onSuccess: (data) => {
      toast.success(`✅ ${data.message}`);
      setSelected(new Set());
      utils.b2cLeadExtraction.history.invalidate();
    },
    onError: (err) => toast.error(`❌ Erreur import : ${err.message}`),
  });

  const communeStatsMutation = trpc.b2cLeadExtraction.getCommuneStats.useQuery(
    { location: '' },
    { enabled: false }
  );

  // ── Formulaire ────────────────────────────────────────────────────────────

  const form = useForm<z.infer<typeof searchSchema>>({
    resolver: zodResolver(searchSchema),
    defaultValues: {
      query: '',
      location: '',
      maxResults: 50,
      housingType: 'all',
      estimatedIncome: 'all',
      hasChildren: false,
      propertyStatus: 'all',
      ageRange: 'all',
    },
  });

  const locationValue = form.watch('location');

  // ── Effets ────────────────────────────────────────────────────────────────

  // Charger les résultats quand l'extraction est terminée
  useEffect(() => {
    if (extractionId && getStatusQuery.data?.extraction?.status === 'done') {
      setIsPolling(false);
      utils.b2cLeadExtraction.getResults.fetch({
        extractionId,
        page: currentPage,
        pageSize,
      }).then((data) => {
        if (data.success) {
          setResults(data.leads as B2CLead[]);
          setTotalPages(data.pagination.totalPages || 0);
        }
      }).catch((err) => toast.error(err.message));
    }
  }, [getStatusQuery.data?.extraction?.status, extractionId, currentPage, pageSize]);

  // Charger les stats de commune quand la localisation change
  useEffect(() => {
    if (locationValue && locationValue.length >= 2) {
      utils.b2cLeadExtraction.getCommuneStats.fetch({ location: locationValue })
        .then(setCommuneStats)
        .catch(() => setCommuneStats(null));
    } else {
      setCommuneStats(null);
    }
  }, [locationValue]);

  // ── Handlers ──────────────────────────────────────────────────────────────

  const onSubmit = (data: z.infer<typeof searchSchema>) => {
    searchMutation.mutate(data);
  };

  const toggleAll = () => {
    if (selected.size === results.length) setSelected(new Set());
    else setSelected(new Set(results.map(r => r._externalId)));
  };

  const handleImport = () => {
    if (selected.size === 0) {
      toast.error('Sélectionnez au moins un particulier');
      return;
    }
    const toImport = results.filter(r => selected.has(r._externalId));
    importMutation.mutate({ businesses: toImport, extractionId: extractionId ?? undefined });
  };

  const handleExportCSV = () => {
    if (results.length === 0) return;

    const headers = ['Nom', 'Adresse', 'Ville', 'Code Postal', 'Téléphone', 'Revenus estimés', 'Statut', 'Département'];
    const rows = results.map(r => [
      r.name,
      r.address,
      r.city,
      r.postalCode || '',
      r.phone || '',
      r.socioDemo?.estimatedIncome ? INCOME_LABELS[r.socioDemo.estimatedIncome] || r.socioDemo.estimatedIncome : '',
      r.socioDemo?.propertyStatus === 'owner' ? 'Propriétaire' : r.socioDemo?.propertyStatus === 'tenant' ? 'Locataire' : '',
      r.socioDemo?.departement || '',
    ]);

    const csvContent = [
      headers.join(','),
      ...rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')),
    ].join('\n');

    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url  = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `extraction_b2c_${new Date().toISOString().split('T')[0]}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success('Export CSV réussi');
  };

  const handleCall = (r: B2CLead) => {
    if (!r.phone) {
      toast.error('Aucun numéro de téléphone disponible');
      return;
    }
    try {
      setCallingId(r._externalId);
      callStore.initiateCall({ phoneNumber: r.phone, prospectName: r.name });
      toast.success(`📞 Appel vers ${r.name} lancé...`);
      setTimeout(() => setCallingId(null), 2000);
    } catch {
      toast.error("Erreur lors de l'initiation de l'appel");
      setCallingId(null);
    }
  };

  const extractionStatus = getStatusQuery.data?.extraction;
  const jobProgress      = getStatusQuery.data?.jobProgress || 0;

  // ── Rendu ─────────────────────────────────────────────────────────────────

  return (
    <div className='p-6 space-y-6 max-w-7xl mx-auto'>

      {/* En-tête */}
      <div className='flex justify-between items-start'>
        <div>
          <h1 className='text-2xl font-bold flex items-center gap-2'>
            <Users className='text-pink-600' />
            Extracteur B2C Socio-Démographique
          </h1>
          <p className='text-slate-500 mt-1'>
            Trouvez des particuliers qualifiés par profil socio-démographique — données INSEE/DGFiP intégrées.
          </p>
        </div>
        <Badge className='bg-pink-100 text-pink-700 border-pink-200 gap-1'>
          <User size={12} /> Particuliers
        </Badge>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className='w-full'>
        <TabsList className='grid w-full max-w-lg grid-cols-3'>
          <TabsTrigger value='search' className='gap-2'>
            <Filter size={14} /> Filtres
          </TabsTrigger>
          <TabsTrigger value='results' disabled={!extractionId} className='gap-2'>
            <Users size={14} /> Résultats {results.length > 0 && `(${results.length})`}
          </TabsTrigger>
          <TabsTrigger value='history' className='gap-2'>
            <History size={14} /> Historique
          </TabsTrigger>
        </TabsList>

        {/* ── TAB: FILTRES DE RECHERCHE ── */}
        <TabsContent value='search' className='mt-4'>
          <div className='grid grid-cols-1 lg:grid-cols-3 gap-6'>

            {/* Formulaire de recherche */}
            <div className='lg:col-span-2'>
              <Card className='border-slate-200 shadow-sm'>
                <CardHeader>
                  <CardTitle className='text-base flex items-center gap-2'>
                    <Search size={16} className='text-pink-600' />
                    Critères de recherche
                  </CardTitle>
                  <CardDescription>
                    Recherchez des particuliers par nom/prénom et affinez par profil socio-démographique.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Form {...form}>
                    <form onSubmit={form.handleSubmit(onSubmit)} className='space-y-5'>

                      {/* Ligne 1 : Nom + Localisation */}
                      <div className='grid grid-cols-1 sm:grid-cols-2 gap-4'>
                        <FormField
                          control={form.control}
                          name='query'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Nom / Prénom</FormLabel>
                              <FormControl>
                                <Input placeholder='ex : Martin, Dupont, Jean...' {...field} />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name='location'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className='flex items-center gap-1'>
                                <MapPin size={12} /> Ville / Code postal
                              </FormLabel>
                              <FormControl>
                                <Input placeholder='ex : Paris, 69001, Lyon...' {...field} />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>

                      <Separator />

                      {/* Filtres socio-démographiques */}
                      <div>
                        <p className='text-sm font-semibold text-slate-700 mb-3 flex items-center gap-2'>
                          <BarChart3 size={14} className='text-pink-600' />
                          Filtres socio-démographiques (INSEE/DGFiP)
                        </p>
                        <div className='grid grid-cols-1 sm:grid-cols-2 gap-4'>

                          {/* Revenus estimés */}
                          <FormField
                            control={form.control}
                            name='estimatedIncome'
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel className='flex items-center gap-1'>
                                  <Wallet size={12} /> Revenus estimés
                                </FormLabel>
                                <Select onValueChange={field.onChange} defaultValue={field.value}>
                                  <FormControl>
                                    <SelectTrigger>
                                      <SelectValue />
                                    </SelectTrigger>
                                  </FormControl>
                                  <SelectContent>
                                    {Object.entries(INCOME_LABELS).map(([k, v]) => (
                                      <SelectItem key={k} value={k}>{v}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </FormItem>
                            )}
                          />

                          {/* Statut propriétaire */}
                          <FormField
                            control={form.control}
                            name='propertyStatus'
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel className='flex items-center gap-1'>
                                  <Home size={12} /> Statut résidentiel
                                </FormLabel>
                                <Select onValueChange={field.onChange} defaultValue={field.value}>
                                  <FormControl>
                                    <SelectTrigger>
                                      <SelectValue />
                                    </SelectTrigger>
                                  </FormControl>
                                  <SelectContent>
                                    {Object.entries(PROPERTY_LABELS).map(([k, v]) => (
                                      <SelectItem key={k} value={k}>{v}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </FormItem>
                            )}
                          />

                          {/* Type de logement */}
                          <FormField
                            control={form.control}
                            name='housingType'
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel className='flex items-center gap-1'>
                                  <Building2 size={12} /> Type de logement
                                </FormLabel>
                                <Select onValueChange={field.onChange} defaultValue={field.value}>
                                  <FormControl>
                                    <SelectTrigger>
                                      <SelectValue />
                                    </SelectTrigger>
                                  </FormControl>
                                  <SelectContent>
                                    {Object.entries(HOUSING_LABELS).map(([k, v]) => (
                                      <SelectItem key={k} value={k}>{v}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </FormItem>
                            )}
                          />

                          {/* Tranche d'âge */}
                          <FormField
                            control={form.control}
                            name='ageRange'
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel className='flex items-center gap-1'>
                                  <TrendingUp size={12} /> Tranche d'âge
                                </FormLabel>
                                <Select onValueChange={field.onChange} defaultValue={field.value}>
                                  <FormControl>
                                    <SelectTrigger>
                                      <SelectValue />
                                    </SelectTrigger>
                                  </FormControl>
                                  <SelectContent>
                                    {Object.entries(AGE_LABELS).map(([k, v]) => (
                                      <SelectItem key={k} value={k}>{v}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </FormItem>
                            )}
                          />

                        </div>

                        {/* Présence d'enfants */}
                        <div className='mt-4'>
                          <FormField
                            control={form.control}
                            name='hasChildren'
                            render={({ field }) => (
                              <FormItem className='flex items-center gap-3 space-y-0 p-3 border rounded-lg bg-slate-50/50'>
                                <FormControl>
                                  <Checkbox
                                    checked={field.value}
                                    onCheckedChange={field.onChange}
                                  />
                                </FormControl>
                                <div>
                                  <FormLabel className='flex items-center gap-2 cursor-pointer'>
                                    <Baby size={14} className='text-pink-500' />
                                    Familles avec enfants uniquement
                                  </FormLabel>
                                  <p className='text-xs text-slate-500 mt-0.5'>
                                    Filtre basé sur le taux de familles avec enfants de la commune (INSEE)
                                  </p>
                                </div>
                              </FormItem>
                            )}
                          />
                        </div>
                      </div>

                      <Separator />

                      {/* Nombre de résultats */}
                      <FormField
                        control={form.control}
                        name='maxResults'
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Nombre maximum de résultats</FormLabel>
                            <Select
                              onValueChange={(v) => field.onChange(parseInt(v))}
                              defaultValue={String(field.value)}
                            >
                              <FormControl>
                                <SelectTrigger>
                                  <SelectValue />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                {[20, 50, 100, 200, 500].map(n => (
                                  <SelectItem key={n} value={String(n)}>{n} résultats</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </FormItem>
                        )}
                      />

                      <Button
                        type='submit'
                        disabled={searchMutation.isPending}
                        className='w-full bg-pink-600 hover:bg-pink-700'
                      >
                        {searchMutation.isPending ? (
                          <>
                            <Loader2 className='mr-2 h-4 w-4 animate-spin' />
                            Extraction en cours...
                          </>
                        ) : (
                          <>
                            <Search className='mr-2 h-4 w-4' />
                            Lancer l'extraction B2C
                          </>
                        )}
                      </Button>
                    </form>
                  </Form>
                </CardContent>
              </Card>
            </div>

            {/* Panel latéral : stats INSEE de la commune */}
            <div className='space-y-4'>
              {communeStats ? (
                <Card className='border-pink-100 bg-pink-50/30 shadow-sm'>
                  <CardHeader className='pb-3'>
                    <CardTitle className='text-sm flex items-center gap-2'>
                      <Info size={14} className='text-pink-600' />
                      Profil INSEE — {communeStats.nom}
                    </CardTitle>
                    <CardDescription className='text-xs'>
                      {communeStats.departement} · {communeStats.region}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className='space-y-3'>
                    <div className='grid grid-cols-2 gap-2 text-xs'>
                      <div className='bg-white rounded-lg p-2 border border-pink-100'>
                        <p className='text-slate-500 font-medium'>Population</p>
                        <p className='font-bold text-slate-800'>{communeStats.population.toLocaleString('fr-FR')}</p>
                      </div>
                      <div className='bg-white rounded-lg p-2 border border-pink-100'>
                        <p className='text-slate-500 font-medium'>Âge médian</p>
                        <p className='font-bold text-slate-800'>{communeStats.ageMedian} ans</p>
                      </div>
                      <div className='bg-white rounded-lg p-2 border border-pink-100'>
                        <p className='text-slate-500 font-medium'>Revenu médian</p>
                        <p className='font-bold text-slate-800'>{communeStats.revenuMedian.toLocaleString('fr-FR')} €</p>
                      </div>
                      <div className='bg-white rounded-lg p-2 border border-pink-100'>
                        <p className='text-slate-500 font-medium'>Propriétaires</p>
                        <p className='font-bold text-slate-800'>{communeStats.tauxProprietaires}%</p>
                      </div>
                    </div>
                    <div className='space-y-1.5'>
                      <Badge className='w-full justify-center text-xs bg-white border border-pink-200 text-pink-700'>
                        💰 {communeStats.profilRevenu}
                      </Badge>
                      <Badge className='w-full justify-center text-xs bg-white border border-pink-200 text-pink-700'>
                        🏠 {communeStats.profilPropriete}
                      </Badge>
                      <Badge className='w-full justify-center text-xs bg-white border border-pink-200 text-pink-700'>
                        👨‍👩‍👧 {communeStats.profilFamille} ({communeStats.pctFamillesEnfants}%)
                      </Badge>
                    </div>
                    <p className='text-[10px] text-slate-400 text-center'>
                      Source : INSEE RP 2020 · DGFiP 2021
                    </p>
                  </CardContent>
                </Card>
              ) : (
                <Card className='border-dashed border-slate-200'>
                  <CardContent className='pt-8 pb-8 text-center text-slate-400'>
                    <MapPin size={32} className='mx-auto mb-3 opacity-20' />
                    <p className='text-sm font-medium'>Profil INSEE</p>
                    <p className='text-xs mt-1'>Entrez une ville pour afficher les données socio-démographiques de la commune</p>
                  </CardContent>
                </Card>
              )}

              {/* Légende des filtres */}
              <Card className='border-slate-100 shadow-sm'>
                <CardHeader className='pb-2'>
                  <CardTitle className='text-xs text-slate-500 font-semibold uppercase tracking-wider'>
                    Comment ça fonctionne ?
                  </CardTitle>
                </CardHeader>
                <CardContent className='text-xs text-slate-600 space-y-2'>
                  <p>🔍 Les filtres socio-démographiques s'appuient sur les données INSEE/DGFiP de la commune cible.</p>
                  <p>📊 Le revenu médian, le taux de propriétaires et l'âge médian sont utilisés pour qualifier les leads.</p>
                  <p>📋 Les particuliers sont extraits depuis Pages Blanches, 118712 et L'Annuaire.</p>
                  <p>✅ Déduplication automatique à l'import dans le CRM.</p>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        {/* ── TAB: RÉSULTATS ── */}
        <TabsContent value='results' className='mt-4'>
          {extractionId && (
            <>
              {/* Barre de progression */}
              {isPolling && extractionStatus?.status === 'processing' && (
                <Card className='mb-4 border-pink-200 bg-pink-50'>
                  <CardContent className='pt-6'>
                    <div className='space-y-2'>
                      <div className='flex items-center justify-between'>
                        <span className='font-semibold flex items-center gap-2'>
                          <Loader2 size={14} className='animate-spin text-pink-600' />
                          Extraction B2C en cours...
                        </span>
                        <span className='text-sm text-slate-600'>{Math.round(jobProgress)}%</span>
                      </div>
                      <div className='h-2 w-full overflow-hidden rounded-full bg-pink-200'>
                        <div
                          className='h-full bg-pink-600 transition-all duration-500'
                          style={{ width: `${jobProgress}%` }}
                        />
                      </div>
                      <p className='text-xs text-slate-500'>
                        Scraping des annuaires publics (Pages Blanches, 118712, L'Annuaire)...
                      </p>
                    </div>
                  </CardContent>
                </Card>
              )}

              {extractionStatus?.status === 'error' && (
                <Card className='mb-4 border-red-200 bg-red-50'>
                  <CardContent className='pt-6 flex items-center gap-3'>
                    <AlertCircle className='text-red-600' size={20} />
                    <div>
                      <p className='font-semibold text-red-700'>Extraction échouée</p>
                      <p className='text-sm text-red-600'>{extractionStatus.errorMessage || 'Erreur inconnue'}</p>
                    </div>
                  </CardContent>
                </Card>
              )}

              {extractionStatus?.status === 'done' && results.length === 0 && (
                <Card className='mb-4 border-slate-200'>
                  <CardContent className='pt-8 pb-8 text-center text-slate-400'>
                    <Users size={40} className='mx-auto mb-3 opacity-20' />
                    <p className='font-medium'>Aucun résultat trouvé</p>
                    <p className='text-sm mt-1'>
                      Essayez d'élargir les filtres ou de changer de localisation.
                    </p>
                  </CardContent>
                </Card>
              )}

              {extractionStatus?.status === 'done' && results.length > 0 && (
                <div className='grid grid-cols-1 lg:grid-cols-3 gap-6'>
                  <div className='lg:col-span-2'>
                    <Card className='border-slate-200 shadow-sm'>
                      <CardHeader>
                        <div className='flex items-center justify-between flex-wrap gap-3'>
                          <div>
                            <CardTitle className='text-lg'>
                              {results.length} particulier(s) trouvé(s)
                            </CardTitle>
                            <CardDescription>
                              Page {currentPage} sur {totalPages} · Source : annuaires publics français
                            </CardDescription>
                          </div>
                          <div className='flex gap-2 flex-wrap'>
                            <Button size='sm' variant='outline' onClick={handleExportCSV}>
                              <FileSpreadsheet className='mr-2 h-4 w-4' />
                              Exporter CSV
                            </Button>
                          </div>
                        </div>
                      </CardHeader>
                      <CardContent>
                    <div className='overflow-x-auto'>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className='w-12'>
                              <Checkbox
                                checked={selected.size === results.length && results.length > 0}
                                onCheckedChange={toggleAll}
                              />
                            </TableHead>
                            <TableHead>Nom</TableHead>
                            <TableHead>Localisation</TableHead>
                            <TableHead>Téléphone</TableHead>
                            <TableHead>Profil socio-démo</TableHead>
                            <TableHead>Actions</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {results.map((r) => (
                            <TableRow key={r._externalId}>
                              <TableCell>
                                <Checkbox
                                  checked={selected.has(r._externalId)}
                                  onCheckedChange={(checked) => {
                                    const newSelected = new Set(selected);
                                    if (checked) newSelected.add(r._externalId);
                                    else newSelected.delete(r._externalId);
                                    setSelected(newSelected);
                                  }}
                                />
                              </TableCell>
                              <TableCell>
                                <div className='flex items-center gap-2'>
                                  <div className='w-7 h-7 rounded-full bg-pink-100 flex items-center justify-center text-pink-600 font-bold text-xs shrink-0'>
                                    {r.name.charAt(0).toUpperCase()}
                                  </div>
                                  <span className='font-semibold text-sm'>{r.name}</span>
                                </div>
                              </TableCell>
                              <TableCell className='text-xs text-slate-600'>
                                <div className='flex flex-col'>
                                  <span>{r.address}</span>
                                  <span className='font-semibold'>{r.city} {r.postalCode && `(${r.postalCode})`}</span>
                                  {r.socioDemo?.departement && (
                                    <span className='text-slate-400'>Dép. {r.socioDemo.departement}</span>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell>
                                {r.phone ? (
                                  <span className='text-xs font-mono bg-slate-100 px-2 py-1 rounded border border-slate-200'>
                                    {r.phone}
                                  </span>
                                ) : (
                                  <span className='text-xs text-slate-300 italic'>Non renseigné</span>
                                )}
                              </TableCell>
                              <TableCell>
                                <div className='flex flex-wrap gap-1'>
                                  {r.socioDemo?.estimatedIncome && r.socioDemo.estimatedIncome !== 'all' && (
                                    <Badge className={cn('text-[10px] px-1.5 py-0', INCOME_COLOR[r.socioDemo.estimatedIncome] || 'bg-slate-100 text-slate-700')}>
                                      💰 {r.socioDemo.estimatedIncome === 'low' ? 'Modeste' :
                                           r.socioDemo.estimatedIncome === 'medium' ? 'Intermédiaire' :
                                           r.socioDemo.estimatedIncome === 'high' ? 'Aisé' : 'Très aisé'}
                                    </Badge>
                                  )}
                                  {r.socioDemo?.propertyStatus && (
                                    <Badge className='text-[10px] px-1.5 py-0 bg-blue-100 text-blue-700'>
                                      🏠 {r.socioDemo.propertyStatus === 'owner' ? 'Propriétaire' : 'Locataire'}
                                    </Badge>
                                  )}
                                  {r.socioDemo?.hasChildren && (
                                    <Badge className='text-[10px] px-1.5 py-0 bg-orange-100 text-orange-700'>
                                      👶 Enfants
                                    </Badge>
                                  )}
                                  {r.socioDemo?.revenuMedianCommune && (
                                    <Badge className='text-[10px] px-1.5 py-0 bg-slate-100 text-slate-600'>
                                      {r.socioDemo.revenuMedianCommune.toLocaleString('fr-FR')} €/an
                                    </Badge>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell>
                                <div className='flex gap-2'>
                                  {r.phone && (
                                    <Button
                                      size='sm'
                                      variant='secondary'
                                      className={cn(
                                        'h-7 px-2 text-[10px] gap-1',
                                        callingId === r._externalId
                                          ? 'bg-green-100 text-green-700 border-green-200'
                                          : 'bg-pink-50 text-pink-700 hover:bg-pink-100 border-pink-200'
                                      )}
                                      onClick={() => handleCall(r)}
                                      disabled={callingId === r._externalId}
                                    >
                                      {callingId === r._externalId ? (
                                        <><CheckCircle2 size={10} /> Lancé</>
                                      ) : (
                                        <><Phone size={10} /> Appeler</>
                                      )}
                                    </Button>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>

                    {/* Pagination */}
                    {totalPages > 1 && (
                      <div className='mt-4 flex items-center justify-between'>
                        <span className='text-sm text-slate-600'>
                          Page {currentPage} sur {totalPages}
                        </span>
                        <div className='flex gap-2'>
                          <Button
                            size='sm'
                            variant='outline'
                            onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
                            disabled={currentPage === 1}
                          >
                            <ChevronLeft className='h-4 w-4' />
                          </Button>
                          <Button
                            size='sm'
                            variant='outline'
                            onClick={() => setCurrentPage(Math.min(totalPages, currentPage + 1))}
                            disabled={currentPage === totalPages}
                          >
                            <ChevronRight className='h-4 w-4' />
                          </Button>
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
              <div className='space-y-4'>
                <B2CExportPanel 
                  extractionId={extractionId || 0} 
                  totalLeads={results.length} 
                  onExportSuccess={() => utils.b2cLeadExtraction.history.invalidate()}
                />
              </div>
            </div>
          )}
            </>
          )}

          {!extractionId && (
            <Card className='border-dashed border-slate-200'>
              <CardContent className='pt-12 pb-12 text-center text-slate-400'>
                <Users size={48} className='mx-auto mb-4 opacity-20' />
                <p className='font-medium'>Aucune extraction lancée</p>
                <p className='text-sm mt-1'>Configurez vos filtres dans l'onglet "Filtres" et lancez une extraction.</p>
                <Button
                  variant='outline'
                  className='mt-4'
                  onClick={() => setActiveTab('search')}
                >
                  <Filter className='mr-2 h-4 w-4' /> Configurer les filtres
                </Button>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* ── TAB: HISTORIQUE ── */}
        <TabsContent value='history' className='mt-4'>
          <Card className='border-slate-200 shadow-sm'>
            <CardHeader>
              <CardTitle className='text-lg'>Historique des extractions B2C</CardTitle>
              <CardDescription>Retrouvez vos 10 dernières recherches de particuliers.</CardDescription>
            </CardHeader>
            <CardContent>
              {history && history.length > 0 ? (
                <div className='space-y-3'>
                  {history.map((h) => (
                    <div
                      key={h.id}
                      className='flex items-center justify-between p-4 border rounded-xl bg-slate-50/50 hover:bg-slate-50 transition-colors'
                    >
                      <div className='flex items-center gap-4'>
                        <div className='p-2 bg-white rounded-lg border shadow-sm'>
                          <Users size={18} className='text-pink-600' />
                        </div>
                        <div>
                          <p className='font-semibold text-sm'>{h.query}</p>
                          <p className='text-xs text-slate-500'>
                            {h.location} · {h.resultsCount} résultat(s) ·{' '}
                            {new Date(h.createdAt).toLocaleDateString('fr-FR')}
                          </p>
                        </div>
                      </div>
                      <div className='flex items-center gap-2'>
                        {h.importedCount > 0 && (
                          <Badge className='bg-green-100 text-green-700 text-xs'>
                            {h.importedCount} importé(s)
                          </Badge>
                        )}
                        <Badge
                          className={cn(
                            'text-xs',
                            h.status === 'done'  ? 'bg-emerald-100 text-emerald-700' :
                            h.status === 'error' ? 'bg-red-100 text-red-700' :
                            'bg-blue-100 text-blue-700'
                          )}
                        >
                          {h.status === 'done' ? '✓ Terminé' :
                           h.status === 'error' ? '✗ Erreur' : '⏳ En cours'}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className='text-center py-12 text-slate-400'>
                  <History size={48} className='mx-auto mb-4 opacity-20' />
                  <p>Aucune extraction B2C enregistrée.</p>
                  <p className='text-sm mt-1'>Lancez votre première extraction depuis l'onglet "Filtres".</p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
