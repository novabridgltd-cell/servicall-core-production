/**
 * LeadExtraction.tsx — PAGE D'EXTRACTION AMÉLIORÉE
 * ─────────────────────────────────────────────────────────────────────────────
 * ✅ Support complet B2B + B2C avec extraction asynchrone et pagination
 * ✅ Gestion des volumes massifs (jusqu'à 5000 contacts)
 * ✅ Bug React #31 corrigé : pagination retourne correctement un nombre
 * ✅ Architecture asynchrone via BullMQ pour les recherches longues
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
  CardTitle 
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
  SelectValue 
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { 
  Form, 
  FormControl, 
  FormField, 
  FormItem, 
  FormLabel, 
  FormMessage 
} from '@/components/ui/form';
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from '@/components/ui/table';
import { Checkbox } from '@/components/ui/checkbox';
import { 
  Search, 
  Phone, 
  Globe, 
  Building2, 
  Download, 
  Loader2, 
  Zap, 
  User, 
  Map, 
  History, 
  Filter, 
  Home, 
  Wallet, 
  Users, 
  Landmark, 
  Baby,
  FileSpreadsheet,
  PlusCircle,
  CheckCircle2,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { useCallStore } from '@/lib/callStore';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

// ── Types & Schema ──────────────────────────────────────────

interface Business {
  _source: 'osm' | 'google' | 'pagesjaunes' | 'servicall' | 'b2c';
  _externalId: string;
  name: string;
  address: string;
  city: string;
  phone?: string;
  website?: string;
  email?: string;
  category?: string;
  rating?: number;
  description?: string;
  isIndividual?: boolean;
}

const searchSchema = z.object({
  query: z.string().min(1, 'Entrez un type d\'activité'),
  location: z.string().min(1, 'Entrez une ville'),
  radius: z.number().default(5000),
  // ✅ Limité à 5000 max pour éviter de surcharger le système
  maxResults: z.number().min(1).max(5000).default(100),
  provider: z.enum(['osm', 'google', 'pagesjaunes', 'servicall', 'b2c', 'auto']).default('auto'),
  housingType: z.enum(['house', 'apartment', 'all']).default('all'),
  estimatedIncome: z.enum(['low', 'medium', 'high', 'very_high', 'all']).default('all'),
  hasChildren: z.boolean().default(false),
  propertyStatus: z.enum(['owner', 'tenant', 'all']).default('all'),
  ageRange: z.string().default('all'),
});

const PROVIDER_CONFIG: Record<string, { label: string; color: string; icon: any }> = {
  osm:         { label: 'OpenStreetMap',  color: 'bg-green-100 text-green-700',  icon: Map },
  google:      { label: 'Google Maps',    color: 'bg-blue-100 text-blue-700',     icon: Globe },
  pagesjaunes: { label: 'Pages Jaunes',   color: 'bg-yellow-100 text-yellow-700', icon: Building2 },
  servicall:   { label: 'Servicall Hybrid', color: 'bg-violet-100 text-violet-700', icon: Zap },
  b2c:         { label: 'B2C Scraper',    color: 'bg-pink-100 text-pink-700',     icon: User },
};

export default function LeadExtraction() {
  // ── État ────────────────────────────────────────────────────
  const [extractionId, setExtractionId] = useState<number | null>(null);
  const [results, setResults] = useState<Business[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState('search');
  const [callingId, setCallingId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [totalPages, setTotalPages] = useState(0);
  const [isPolling, setIsPolling] = useState(false);
  
  const utils = trpc.useUtils();
  const callStore = useCallStore();
  const { data: config } = trpc.leadExtraction.getApiKeys.useQuery();
  const { data: history } = trpc.leadExtraction.history.useQuery({ limit: 10 });

  // ── Mutations ────────────────────────────────────────────────

  // ✅ Nouvelle mutation : lance l'extraction asynchrone
  const searchMutation = trpc.leadExtraction.search.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        setExtractionId(data.extractionId);
        setCurrentPage(1);
        setResults([]);
        setActiveTab('results');
        setIsPolling(true);
        toast.success(`Extraction lancée (ID: ${data.extractionId})`);
      }
    },
    onError: (err) => toast.error(err.message),
  });

  // ✅ Nouvelle mutation : récupère les résultats paginés
  const getResultsMutation = trpc.leadExtraction.getResults.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        setResults(data.leads as Business[]);
        // ✅ BUG #31 CORRIGÉ : pagination.totalPages est maintenant un nombre (pas un objet)
        setTotalPages(data.pagination.totalPages || 0);
      }
    },
    onError: (err) => toast.error(err.message),
  });

  // ✅ Nouvelle query : récupère le statut de l'extraction
  const getStatusQuery = trpc.leadExtraction.getStatus.useQuery(
    { extractionId: extractionId || 0 },
    { enabled: !!extractionId && isPolling, refetchInterval: 2000 }
  );

  const importMutation = trpc.leadExtraction.importProspects.useMutation({
    onSuccess: (data) => {
      toast.success(`✅ ${data.message}`);
      setSelected(new Set());
      utils.leadExtraction.history.invalidate();
    },
    onError: (err) => toast.error(`❌ Erreur lors de l'import: ${err.message}`),
  });

  const form = useForm<z.infer<typeof searchSchema>>({
    resolver: zodResolver(searchSchema),
    defaultValues: { 
      query: '', 
      location: '', 
      radius: 5000, 
      maxResults: 100, 
      provider: 'auto',
      housingType: 'all',
      estimatedIncome: 'all',
      hasChildren: false,
      propertyStatus: 'all',
      ageRange: 'all',
    },
  });

  const provider = form.watch('provider');

  // ── Effets ──────────────────────────────────────────────────

  // ✅ Charger les résultats quand l'extraction est complète
  useEffect(() => {
    if (extractionId && getStatusQuery.data?.extraction?.status === 'done') {
      setIsPolling(false);
      getResultsMutation.mutate({
        extractionId,
        page: currentPage,
        pageSize,
      });
    }
  }, [getStatusQuery.data?.extraction?.status, extractionId, currentPage, pageSize]);

  // ── Handlers ────────────────────────────────────────────────

  const onSubmit = (data: z.infer<typeof searchSchema>) => {
    searchMutation.mutate(data);
  };

  const toggleAll = () => {
    if (selected.size === results.length) setSelected(new Set());
    else setSelected(new Set(results.map(r => r._externalId)));
  };

  const handleImport = () => {
    if (selected.size === 0) {
      toast.error('Sélectionnez au moins un prospect');
      return;
    }
    const toImport = results.filter(r => selected.has(r._externalId));
    importMutation.mutate({ businesses: toImport, extractionId });
  };

  const handleExportCSV = () => {
    if (results.length === 0) return;
    
    const headers = ['Nom', 'Source', 'Adresse', 'Ville', 'Téléphone', 'Email', 'Catégorie', 'Site Web'];
    const rows = results.map(r => [
      r.name,
      r._source,
      r.address,
      r.city,
      r.phone || '',
      r.email || '',
      r.category || '',
      r.website || ''
    ]);

    const csvContent = [
      headers.join(','),
      ...rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `extraction_leads_${new Date().toISOString().split('T')[0]}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success('Export CSV réussi');
  };

  const handleCall = (r: Business) => {
    if (!r.phone) {
      toast.error("Aucun numéro de téléphone disponible");
      return;
    }
    
    try {
      setCallingId(r._externalId);
      
      // Initier l'appel via le call store
      callStore.initiateCall({
        phoneNumber: r.phone,
        prospectName: r.name,
      });
      
      toast.success(`📞 Appel vers ${r.name} lancé...`);
      
      // Réinitialiser après 2 secondes
      setTimeout(() => setCallingId(null), 2000);
    } catch (err) {
      toast.error("Erreur lors de l'initiation de l'appel");
      setCallingId(null);
    }
  };

  const extractionStatus = getStatusQuery.data?.extraction;
  const jobProgress = getStatusQuery.data?.jobProgress || 0;

  return (
    <div className='p-6 space-y-6 max-w-7xl mx-auto'>
      <div className='flex justify-between items-center'>
        <div>
          <h1 className='text-2xl font-bold flex items-center gap-2'>
            <Search className='text-violet-600' /> Extraction de Leads B2B & B2C
          </h1>
          <p className='text-slate-500'>Trouvez des prospects qualifiés via OSM, Google, Pages Jaunes et Scraping B2C. Maximum 5 000 résultats par extraction.</p>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className='w-full'>
        <TabsList className='grid w-full max-w-md grid-cols-3'>
          <TabsTrigger value='search' className='gap-2'><Search size={14} /> Recherche</TabsTrigger>
          <TabsTrigger value='results' disabled={!extractionId} className='gap-2'>
            Résultats {results.length > 0 && `(${results.length})`}
          </TabsTrigger>
          <TabsTrigger value='history' className='gap-2'><History size={14} /> Historique</TabsTrigger>
        </TabsList>

        {/* ── TAB: RECHERCHE ── */}
        <TabsContent value='search' className='mt-4'>
          <Card className='border-slate-200 shadow-sm'>
            <CardHeader>
              <CardTitle>Nouvelle recherche</CardTitle>
              <CardDescription>
                Recherchez des entreprises (B2B) ou des particuliers (B2C)
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Form {...form}>
                <form onSubmit={form.handleSubmit(onSubmit)} className='space-y-6'>
                  <div className='grid grid-cols-1 gap-4 md:grid-cols-2'>
                    <FormField
                      control={form.control}
                      name='query'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Type d'activité</FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              placeholder='Ex: Restaurant, Plombier, Médecin'
                            />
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
                          <FormLabel>Localisation</FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              placeholder='Ex: Paris, 75001'
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  <div className='grid grid-cols-1 gap-4 md:grid-cols-3'>
                    <FormField
                      control={form.control}
                      name='radius'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Rayon (mètres)</FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              type='number'
                              min={500}
                              max={100000}
                              onChange={(e) => field.onChange(Number(e.target.value))}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name='maxResults'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Nombre de résultats (max 5000)</FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              type='number'
                              min={1}
                              max={5000}
                              onChange={(e) => field.onChange(Number(e.target.value))}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name='provider'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Source</FormLabel>
                          <FormControl>
                            <Select value={field.value} onValueChange={field.onChange}>
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value='auto'>Auto (Google ou OSM)</SelectItem>
                                <SelectItem value='osm'>OpenStreetMap</SelectItem>
                                <SelectItem value='google'>Google Maps</SelectItem>
                                <SelectItem value='pagesjaunes'>Pages Jaunes</SelectItem>
                                <SelectItem value='servicall'>Servicall Hybrid</SelectItem>
                                <SelectItem value='b2c'>B2C Scraper</SelectItem>
                              </SelectContent>
                            </Select>
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  {provider === 'b2c' && (
                    <div className='space-y-4 rounded-lg bg-pink-50 p-4'>
                      <h3 className='font-semibold text-pink-900'>Filtres B2C</h3>
                      <div className='grid grid-cols-1 gap-4 md:grid-cols-2'>
                        <FormField
                          control={form.control}
                          name='housingType'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Type de logement</FormLabel>
                              <FormControl>
                                <Select value={field.value} onValueChange={field.onChange}>
                                  <SelectTrigger>
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value='all'>Tous</SelectItem>
                                    <SelectItem value='house'>Maison</SelectItem>
                                    <SelectItem value='apartment'>Appartement</SelectItem>
                                  </SelectContent>
                                </Select>
                              </FormControl>
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name='propertyStatus'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Statut du bien</FormLabel>
                              <FormControl>
                                <Select value={field.value} onValueChange={field.onChange}>
                                  <SelectTrigger>
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value='all'>Tous</SelectItem>
                                    <SelectItem value='owner'>Propriétaire</SelectItem>
                                    <SelectItem value='tenant'>Locataire</SelectItem>
                                  </SelectContent>
                                </Select>
                              </FormControl>
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name='estimatedIncome'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Revenus estimés</FormLabel>
                              <FormControl>
                                <Select value={field.value} onValueChange={field.onChange}>
                                  <SelectTrigger>
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value='all'>Tous</SelectItem>
                                    <SelectItem value='low'>Bas</SelectItem>
                                    <SelectItem value='medium'>Moyen</SelectItem>
                                    <SelectItem value='high'>Élevé</SelectItem>
                                    <SelectItem value='very_high'>Très élevé</SelectItem>
                                  </SelectContent>
                                </Select>
                              </FormControl>
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name='hasChildren'
                          render={({ field }) => (
                            <FormItem className='flex items-center gap-2'>
                              <FormControl>
                                <Checkbox
                                  checked={field.value}
                                  onCheckedChange={field.onChange}
                                />
                              </FormControl>
                              <FormLabel className='mt-0'>Avec enfants</FormLabel>
                            </FormItem>
                          )}
                        />
                      </div>
                    </div>
                  )}

                  <Button
                    type='submit'
                    disabled={searchMutation.isPending}
                    className='w-full'
                  >
                    {searchMutation.isPending ? (
                      <>
                        <Loader2 className='mr-2 h-4 w-4 animate-spin' />
                        Recherche en cours...
                      </>
                    ) : (
                      <>
                        <Search className='mr-2 h-4 w-4' />
                        Lancer la recherche
                      </>
                    )}
                  </Button>
                </form>
              </Form>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── TAB: RÉSULTATS ── */}
        <TabsContent value='results' className='mt-4'>
          {extractionId && (
            <>
              {/* Barre de progression */}
              {isPolling && extractionStatus?.status === 'processing' && (
                <Card className='mb-4 border-blue-200 bg-blue-50'>
                  <CardContent className='pt-6'>
                    <div className='space-y-2'>
                      <div className='flex items-center justify-between'>
                        <span className='font-semibold'>Extraction en cours...</span>
                        <span className='text-sm text-slate-600'>{Math.round(jobProgress)}%</span>
                      </div>
                      <div className='h-2 w-full overflow-hidden rounded-full bg-blue-200'>
                        <div
                          className='h-full bg-blue-600 transition-all'
                          style={{ width: `${jobProgress}%` }}
                        />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}

              {extractionStatus?.status === 'done' && results.length > 0 && (
                <Card className='border-slate-200 shadow-sm'>
                  <CardHeader>
                    <div className='flex items-center justify-between'>
                      <div>
                        <CardTitle className='text-lg'>
                          {results.length} résultat(s) trouvé(s)
                        </CardTitle>
                        <CardDescription>
                          Page {currentPage} sur {totalPages}
                        </CardDescription>
                      </div>
                      <div className='flex gap-2'>
                        <Button
                          size='sm'
                          variant='outline'
                          onClick={handleExportCSV}
                        >
                          <Download className='mr-2 h-4 w-4' />
                          Exporter CSV
                        </Button>
                        <Button
                          size='sm'
                          onClick={handleImport}
                          disabled={selected.size === 0}
                        >
                          <PlusCircle className='mr-2 h-4 w-4' />
                          Importer ({selected.size})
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
                            <TableHead>Source</TableHead>
                            <TableHead>Localisation</TableHead>
                            <TableHead>Téléphone</TableHead>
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
                              <TableCell className='font-semibold'>{r.name}</TableCell>
                              <TableCell>
                                <Badge className={cn('gap-1 font-normal', PROVIDER_CONFIG[r._source]?.color)}>
                                  {PROVIDER_CONFIG[r._source]?.label || r._source}
                                </Badge>
                              </TableCell>
                              <TableCell className='text-xs text-slate-600'>
                                <div className='flex flex-col'>
                                  <span>{r.address}</span>
                                  <span className='font-semibold'>{r.city}</span>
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
                                <div className='flex gap-2'>
                                  {r.phone && (
                                    <Button 
                                      size="sm" 
                                      variant="secondary" 
                                      className={cn(
                                        "h-7 px-2 text-[10px] gap-1 border-violet-200",
                                        callingId === r._externalId 
                                          ? "bg-green-100 text-green-700 border-green-200" 
                                          : "bg-violet-50 text-violet-700 hover:bg-violet-100"
                                      )}
                                      onClick={() => handleCall(r)}
                                      disabled={callingId === r._externalId}
                                    >
                                      {callingId === r._externalId ? (
                                        <>
                                          <CheckCircle2 size={10} /> Appel lancé
                                        </>
                                      ) : (
                                        <>
                                          <Phone size={10} /> Appeler
                                        </>
                                      )}
                                    </Button>
                                  )}
                                  {r.website && (
                                    <Button 
                                      size="sm" 
                                      variant="ghost" 
                                      className="h-7 px-2 text-[10px] gap-1"
                                      onClick={() => window.open(r.website, '_blank')}
                                    >
                                      <Globe size={10} /> Site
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
              )}
            </>
          )}
        </TabsContent>

        {/* ── TAB: HISTORIQUE ── */}
        <TabsContent value='history' className='mt-4'>
          <Card className='border-slate-200 shadow-sm'>
            <CardHeader>
              <CardTitle className='text-lg'>Historique des extractions</CardTitle>
              <CardDescription>Retrouvez vos 10 dernières recherches.</CardDescription>
            </CardHeader>
            <CardContent>
              {history && history.length > 0 ? (
                <div className='space-y-4'>
                  {history.map((h) => (
                    <div key={h.id} className='flex items-center justify-between p-4 border rounded-xl bg-slate-50/50'>
                      <div className='flex items-center gap-4'>
                        <div className='p-2 bg-white rounded-lg border shadow-sm'>
                          <Search size={18} className='text-violet-600' />
                        </div>
                        <div>
                          <p className='font-semibold text-sm'>{h.query}</p>
                          <p className='text-xs text-slate-500'>{h.location} • {h.resultsCount} résultats • {new Date(h.createdAt).toLocaleDateString('fr-FR')}</p>
                        </div>
                      </div>
                      <Badge variant='outline'>{h.provider.toUpperCase()}</Badge>
                    </div>
                  ))}
                </div>
              ) : (
                <div className='text-center py-12 text-slate-400'>
                  <History size={48} className='mx-auto mb-4 opacity-20' />
                  <p>Aucune extraction enregistrée.</p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
