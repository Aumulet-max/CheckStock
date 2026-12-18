// =========================================================================
// 1. SUPABASE CONFIGURATION
// =========================================================================
const DEFAULT_SUPABASE_URL = 'https://zdqikopojespysbccpgd.supabase.co';
const DEFAULT_SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpkcWlrb3BvamVzcHlzYmNjcGdkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcxNzIyMzEsImV4cCI6MjExMjc0ODIzMX0.YzwrMzdfp7c6wo5UdMI4HGS9uJLKONtNijoy8uCRSNQ';

const CONFIG_STORAGE_KEY = 'petshop_supabase_config_v1';

function getSupabaseConfig() {
    if (DEFAULT_SUPABASE_URL && DEFAULT_SUPABASE_KEY) {
        return { url: DEFAULT_SUPABASE_URL.trim(), key: DEFAULT_SUPABASE_KEY.trim() };
    }
    try {
        const saved = localStorage.getItem(CONFIG_STORAGE_KEY);
        if (saved) return JSON.parse(saved);
    } catch (e) {}
    return { url: '', key: '' };
}
