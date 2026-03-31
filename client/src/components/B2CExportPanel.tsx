/**
 * B2CExportPanel.tsx — PANNEAU D'EXPORT CRM AVANCÉ
 * ─────────────────────────────────────────────────────────────────────────────
 * Composant pour exporter les leads B2C vers le CRM avec :
 *   - Filtrage Bloctel automatique
 *   - Filtrage par score de qualité
 *   - Inclusion optionnelle de l'enrichissement IRIS/DVF
 *   - Support de multiples destinations (CRM, CSV, Webhook, HubSpot, Salesforce)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState } from 'react';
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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  FormDescription,
} from '@/components/ui/form';
import { Checkbox } from '@/components/ui/checkbox';
import { Separator } from '@/components/ui/separator';
import { Slider } from '@/components/ui/slider';
import {
  Send,
  FileSpreadsheet,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Shield,
  BarChart3,
  MapPin,
  Home,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';

// ── Schéma ────────────────────────────────────────────────────────────────────

const exportSchema = z.object({
  destination: z.enum(['crm', 'csv', 'webhook', 'hubspot', 'salesforce']),
  webhookUrl: z.string().url().optional().or(z.literal('')),
  excludeBlocktel: z.boolean().default(true),
  minQualityScore: z.number().min(0).max(100).default(50),
  includeIris: z.boolean().default(true),
  includeDvf: z.boolean().default(true),
  includeSocioDemo: z.boolean().default(true),
});

type ExportFormData = z.infer<typeof exportSchema>;

interface B2CExportPanelProps {
  extractionId: number;
  totalLeads: number;
  onExportSuccess?: (result: any) => void;
}

// ── Composant ─────────────────────────────────────────────────────────────────

export function B2CExportPanel({
  extractionId,
  totalLeads,
  onExportSuccess,
}: B2CExportPanelProps) {
  const [qualityScore, setQualityScore] = useState(50);
  const [isExporting, setIsExporting] = useState(false);

  const form = useForm<ExportFormData>({
    resolver: zodResolver(exportSchema),
    defaultValues: {
      destination: 'crm',
      excludeBlocktel: true,
      minQualityScore: 50,
      includeIris: true,
      includeDvf: true,
      includeSocioDemo: true,
    },
  });

  const exportMutation = trpc.b2cLeadExtraction.exportToCrm.useMutation({
    onSuccess: (data) => {
      setIsExporting(false);
      if (data.success) {
        toast.success(`✅ ${data.message}`);
        if (data.failed > 0) {
          toast.warning(`⚠️ ${data.failed} lead(s) filtrés`);
        }
        onExportSuccess?.(data);
      }
    },
    onError: (err) => {
      setIsExporting(false);
      toast.error(`❌ Erreur export : ${err.message}`);
    },
  });

  const onSubmit = async (data: ExportFormData) => {
    if (!extractionId) {
      toast.error('Aucune extraction sélectionnée');
      return;
    }

    setIsExporting(true);
    exportMutation.mutate({
      extractionId,
      ...data,
      minQualityScore: qualityScore,
    });
  };

  const destination = form.watch('destination');
  const excludeBlocktel = form.watch('excludeBlocktel');
  const includeIris = form.watch('includeIris');
  const includeDvf = form.watch('includeDvf');

  // Estimer le nombre de leads après filtrage
  const estimatedLeads = Math.round(totalLeads * (qualityScore / 100) * (excludeBlocktel ? 0.95 : 1));

  return (
    <Card className='border-slate-200 shadow-sm'>
      <CardHeader>
        <CardTitle className='text-lg flex items-center gap-2'>
          <Send className='text-blue-600' size={20} />
          Export CRM Avancé
        </CardTitle>
        <CardDescription>
          Exportez les leads vers votre CRM avec filtres de qualité automatiques (Bloctel, score, enrichissement).
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className='space-y-6'>

            {/* Destination */}
            <div>
              <FormField
                control={form.control}
                name='destination'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className='flex items-center gap-2'>
                      <Zap size={14} className='text-blue-600' />
                      Destination
                    </FormLabel>
                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value='crm'>📊 CRM Local (Servicall)</SelectItem>
                        <SelectItem value='csv'>📄 Fichier CSV</SelectItem>
                        <SelectItem value='webhook'>🔗 Webhook personnalisé</SelectItem>
                        <SelectItem value='hubspot'>🎯 HubSpot</SelectItem>
                        <SelectItem value='salesforce'>☁️ Salesforce</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormDescription>
                      {destination === 'crm' && 'Importe directement dans votre base de prospects Servicall.'}
                      {destination === 'csv' && 'Génère un fichier CSV téléchargeable.'}
                      {destination === 'webhook' && 'Envoie les données à une URL personnalisée.'}
                      {destination === 'hubspot' && 'Synchronise avec votre compte HubSpot.'}
                      {destination === 'salesforce' && 'Synchronise avec votre instance Salesforce.'}
                    </FormDescription>
                  </FormItem>
                )}
              />
            </div>

            {/* URL Webhook (si sélectionné) */}
            {destination === 'webhook' && (
              <FormField
                control={form.control}
                name='webhookUrl'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>URL du Webhook</FormLabel>
                    <FormControl>
                      <Input
                        placeholder='https://votre-api.com/webhook/b2c'
                        type='url'
                        {...field}
                      />
                    </FormControl>
                    <FormDescription>
                      Les leads seront envoyés en POST JSON à cette URL.
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <Separator />

            {/* Filtres de qualité */}
            <div className='space-y-4'>
              <p className='text-sm font-semibold text-slate-700 flex items-center gap-2'>
                <Shield size={14} className='text-blue-600' />
                Filtres de Qualité
              </p>

              {/* Filtrage Bloctel */}
              <FormField
                control={form.control}
                name='excludeBlocktel'
                render={({ field }) => (
                  <FormItem className='flex items-center gap-3 space-y-0 p-3 border rounded-lg bg-slate-50/50'>
                    <FormControl>
                      <Checkbox
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                    <div className='flex-1'>
                      <FormLabel className='flex items-center gap-2 cursor-pointer'>
                        <AlertCircle size={14} className='text-orange-500' />
                        Exclure numéros Bloctel
                      </FormLabel>
                      <p className='text-xs text-slate-500 mt-0.5'>
                        Filtre automatiquement les numéros inscrits sur la liste d'opposition au démarchage téléphonique.
                        Recommandé pour la conformité légale.
                      </p>
                    </div>
                    <Badge className='bg-orange-100 text-orange-700 text-xs'>
                      {excludeBlocktel ? '✓ Actif' : '✗ Inactif'}
                    </Badge>
                  </FormItem>
                )}
              />

              {/* Score de qualité minimum */}
              <div className='space-y-2'>
                <div className='flex items-center justify-between'>
                  <FormLabel className='flex items-center gap-2'>
                    <BarChart3 size={14} className='text-blue-600' />
                    Score de qualité minimum
                  </FormLabel>
                  <Badge className='bg-blue-100 text-blue-700 text-xs'>
                    {qualityScore}/100
                  </Badge>
                </div>
                <Slider
                  value={[qualityScore]}
                  onValueChange={(v) => {
                    setQualityScore(v[0]);
                    form.setValue('minQualityScore', v[0]);
                  }}
                  min={0}
                  max={100}
                  step={5}
                  className='w-full'
                />
                <p className='text-xs text-slate-500'>
                  Seuls les leads avec un score ≥ {qualityScore} seront exportés.
                  Score basé sur : validité téléphone, présence email, données complètes, enrichissement.
                </p>
              </div>
            </div>

            <Separator />

            {/* Enrichissement */}
            <div className='space-y-3'>
              <p className='text-sm font-semibold text-slate-700 flex items-center gap-2'>
                <MapPin size={14} className='text-green-600' />
                Enrichissement des Données
              </p>

              {/* IRIS */}
              <FormField
                control={form.control}
                name='includeIris'
                render={({ field }) => (
                  <FormItem className='flex items-center gap-3 space-y-0 p-3 border rounded-lg bg-slate-50/50'>
                    <FormControl>
                      <Checkbox
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                    <div className='flex-1'>
                      <FormLabel className='flex items-center gap-2 cursor-pointer'>
                        <MapPin size={14} className='text-green-600' />
                        Données IRIS (Quartiers INSEE)
                      </FormLabel>
                      <p className='text-xs text-slate-500 mt-0.5'>
                        Ajoute le profil socio-démographique du quartier : revenu médian, taux pauvreté, chômage, diplômes.
                      </p>
                    </div>
                    <Badge className={`text-xs ${includeIris ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-600'}`}>
                      {includeIris ? '✓ Inclus' : '✗ Exclu'}
                    </Badge>
                  </FormItem>
                )}
              />

              {/* DVF */}
              <FormField
                control={form.control}
                name='includeDvf'
                render={({ field }) => (
                  <FormItem className='flex items-center gap-3 space-y-0 p-3 border rounded-lg bg-slate-50/50'>
                    <FormControl>
                      <Checkbox
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                    <div className='flex-1'>
                      <FormLabel className='flex items-center gap-2 cursor-pointer'>
                        <Home size={14} className='text-purple-600' />
                        Données DVF (Valeurs Immobilières)
                      </FormLabel>
                      <p className='text-xs text-slate-500 mt-0.5'>
                        Ajoute l'estimation de la valeur immobilière : prix au m², surface estimée, valeur du bien.
                      </p>
                    </div>
                    <Badge className={`text-xs ${includeDvf ? 'bg-purple-100 text-purple-700' : 'bg-slate-100 text-slate-600'}`}>
                      {includeDvf ? '✓ Inclus' : '✗ Exclu'}
                    </Badge>
                  </FormItem>
                )}
              />

              {/* Socio-démo */}
              <FormField
                control={form.control}
                name='includeSocioDemo'
                render={({ field }) => (
                  <FormItem className='flex items-center gap-3 space-y-0 p-3 border rounded-lg bg-slate-50/50'>
                    <FormControl>
                      <Checkbox
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                    <div className='flex-1'>
                      <FormLabel className='flex items-center gap-2 cursor-pointer'>
                        <BarChart3 size={14} className='text-indigo-600' />
                        Profil Socio-Démographique
                      </FormLabel>
                      <p className='text-xs text-slate-500 mt-0.5'>
                        Ajoute les filtres socio-démo appliqués : revenus estimés, statut propriétaire, présence enfants.
                      </p>
                    </div>
                  </FormItem>
                )}
              />
            </div>

            <Separator />

            {/* Estimation */}
            <div className='p-4 bg-blue-50 border border-blue-200 rounded-lg'>
              <p className='text-sm font-semibold text-blue-900 mb-2'>📊 Estimation</p>
              <div className='grid grid-cols-3 gap-4 text-center'>
                <div>
                  <p className='text-xs text-blue-600 font-medium'>Total leads</p>
                  <p className='text-lg font-bold text-blue-900'>{totalLeads}</p>
                </div>
                <div>
                  <p className='text-xs text-blue-600 font-medium'>Après filtres</p>
                  <p className='text-lg font-bold text-blue-900'>{estimatedLeads}</p>
                </div>
                <div>
                  <p className='text-xs text-blue-600 font-medium'>Rétention</p>
                  <p className='text-lg font-bold text-blue-900'>
                    {totalLeads > 0 ? Math.round((estimatedLeads / totalLeads) * 100) : 0}%
                  </p>
                </div>
              </div>
              <p className='text-xs text-blue-600 mt-3'>
                Basé sur : score qualité ≥ {qualityScore} {excludeBlocktel ? '+ filtrage Bloctel' : ''}
              </p>
            </div>

            {/* Bouton d'export */}
            <Button
              type='submit'
              disabled={isExporting || !extractionId}
              className='w-full bg-blue-600 hover:bg-blue-700'
              size='lg'
            >
              {isExporting ? (
                <>
                  <Loader2 className='mr-2 h-4 w-4 animate-spin' />
                  Export en cours...
                </>
              ) : (
                <>
                  <Send className='mr-2 h-4 w-4' />
                  Exporter {estimatedLeads} lead(s) vers {destination === 'crm' ? 'CRM' : destination.toUpperCase()}
                </>
              )}
            </Button>

            <p className='text-xs text-slate-500 text-center'>
              💡 Les leads sont filtrés et enrichis en temps réel selon vos paramètres.
            </p>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
