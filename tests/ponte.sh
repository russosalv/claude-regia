#!/usr/bin/env bash
# Prova `script/ponte` in locale con un tailscale finto: il server su 127.0.0.1,
# un invio che finisce in casella col mittente dato da whois, i rifiuti
# (sessione spenta, destinatario non ammesso, utente diverso).
set -u
S=$(cd "$(dirname "$0")/../script" && pwd)
ko=0
fallisci() { echo "KO: $1"; ko=1; }

d=$(mktemp -d)
mkdir -p "$d/bin" "$d/home/.claude/regia/ponte"
cat > "$d/bin/tailscale" <<'EOF'
#!/usr/bin/env bash
case "$1" in
  status) echo '{"BackendState":"Running","Self":{"DNSName":"casa.tn.ts.net.","UserID":7,"TailscaleIPs":["127.0.0.1"]},
    "Peer":{"a":{"DNSName":"russosalv-optiplex-7040.tn.ts.net.","UserID":7,"Online":true,"TailscaleIPs":["127.0.0.1"]},
            "b":{"DNSName":"xps-vecchio.tn.ts.net.","UserID":7,"Online":false,"TailscaleIPs":["127.0.0.9"]}}}' ;;
  whois) [ "$2" = --json ] || exit 2; echo "{\"Node\":{\"Name\":\"ufficio.tn.ts.net.\",\"User\":$(cat "$REGIA_TEST_DIR/utente")}}" ;;
esac
EOF
chmod +x "$d/bin/tailscale"
echo 7 > "$d/utente"
porta=$((40000 + RANDOM % 20000))
export HOME="$d/home" REGIA_TEST_DIR="$d" REGIA_PONTE_TAILSCALE="$d/bin/tailscale" REGIA_PONTE_IP=127.0.0.1 REGIA_PONTE_PORTA=$porta
# Il ponte importa `posta` dalla sua stessa cartella, come in ~/.claude/regia/bin.
cp "$S/ponte" "$S/posta" "$d/bin/"
P="$d/bin/ponte"
battito() { printf '{"sessione":"S1","battito":%s}' "$(($(date +%s) * 1000))" > "$HOME/.claude/regia/ponte/sessione.json"; }

pid=$(python3 -I "$P" avvia) || fallisci 'avvia non parte'
[ "$(python3 -I "$P" avvia)" = "$pid" ] || fallisci 'avvia non e idempotente'

echo ciao | python3 -I "$P" invia optiplex principale --da principale 2>"$d/err" && fallisci 'senza sessione accetta'
grep -q 'nessuna sessione' "$d/err" || fallisci "errore senza sessione: $(cat "$d/err")"

battito
out=$(echo 'ciao dal mac' | python3 -I "$P" invia optiplex principale --da principale) || fallisci "invio: $out"
echo "$out" | grep -q '"macchina": "russosalv-optiplex-7040"' || fallisci "risposta invio: $out"
riga=$(tail -1 "$HOME/.claude/regia/posta/posta.jsonl")
echo "$riga" | grep -q '"da": "principale@ufficio"' || fallisci "mittente: $riga"
echo "$riga" | grep -q '"sessione": "S1"' || fallisci "sessione: $riga"
echo "$riga" | grep -q '"via": "ponte"' || fallisci "via: $riga"

echo x | python3 -I "$P" invia optiplex revisore --da principale 2>"$d/err" && fallisci 'accetta un subagente'
echo x | python3 -I "$P" invia xps principale --da principale 2>"$d/err" && fallisci 'accetta una macchina spenta'
grep -q 'nessuna macchina' "$d/err" || fallisci "macchina spenta: $(cat "$d/err")"

echo 8 > "$d/utente"
echo x | python3 -I "$P" invia optiplex principale --da principale 2>"$d/err" && fallisci 'accetta un altro utente'
grep -q 'stesso utente' "$d/err" || fallisci "altro utente: $(cat "$d/err")"
echo 7 > "$d/utente"

python3 -I "$P" macchine | grep -q 'russosalv-optiplex-7040 (127.0.0.1): ponte acceso' || fallisci 'macchine'

kill "$pid" 2>/dev/null
rm -rf "$d"
[ $ko = 0 ] && echo 'ponte: tutto ok'
exit $ko
