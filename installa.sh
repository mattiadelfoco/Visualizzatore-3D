#!/usr/bin/env bash
# Installa IdroOre su un server Ubuntu o Debian, oppure lo aggiorna se c'è già. I dati non si toccano.
#   curl -fsSLo installa.sh <indirizzo di questo file> && sudo bash installa.sh
set -euo pipefail

REPO=${REPO:-https://github.com/mattiadelfoco/Visualizzatore-3D.git}
RAMO=${RAMO:-claude/wizardly-mendel-l4x4tv}
CARTELLA=${CARTELLA:-/opt/idroore}

dico() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fermo() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }
chiedi() { local r; read -r -p "$1" r </dev/tty || fermo 'Installazione interrotta.'; printf '%s' "$r"; }
valore() { [ ! -f "$CARTELLA/.env" ] || sed -n "s/^$1=//p" "$CARTELLA/.env" | tail -1; }
# L'indirizzo della scheda di rete, se è pubblico; altrimenti quello visto da fuori.
mio_ip() {
  local ip; ip=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)
  if [ -z "$ip" ] || [[ $ip =~ ^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2[0-9]|3[01])\.|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.) ]]; then
    ip=$(curl -4fsS --max-time 10 https://api.ipify.org 2>/dev/null || true)
  fi
  printf '%s' "$ip"
}

[ "$(id -u)" = 0 ] || fermo 'Serve essere amministratore: scrivi  sudo bash installa.sh'
command -v apt-get >/dev/null || fermo 'Questo programma di installazione funziona solo su Ubuntu o Debian.'
. /etc/os-release

dico '1 di 4. Preparo il server'
export DEBIAN_FRONTEND=noninteractive
mancano=()
for c in git curl openssl; do command -v "$c" >/dev/null || mancano+=("$c"); done
if ! docker compose version >/dev/null 2>&1 && [ "$ID" = ubuntu ]; then mancano+=(docker.io docker-compose-v2 docker-buildx); fi
if [ ${#mancano[@]} -gt 0 ]; then
  apt-get update -qq
  apt-get install -y -qq ca-certificates "${mancano[@]}" >/dev/null
fi
docker compose version >/dev/null 2>&1 || { curl -fsSL https://get.docker.com | sh; }
docker info >/dev/null 2>&1 || systemctl enable --now docker
# Costruire il programma chiede memoria: sui server piccoli si aggiunge un po' di spazio di scambio.
if [ "$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)" -lt 3500 ] && [ "$(wc -l </proc/swaps)" -lt 2 ] && [ ! -e /scambio ]; then
  if fallocate -l 2G /scambio && chmod 600 /scambio && mkswap -q /scambio && swapon /scambio; then echo '/scambio none swap sw 0 0' >>/etc/fstab; else rm -f /scambio; fi
fi

dico '2 di 4. Scarico il programma'
if [ -d "$CARTELLA/.git" ]; then
  git -C "$CARTELLA" fetch -q --depth 1 origin "$RAMO"
  git -C "$CARTELLA" checkout -q --force FETCH_HEAD
else
  git clone -q --depth 1 --branch "$RAMO" "$REPO" "$CARTELLA"
fi

dico '3 di 4. Indirizzo'
DOMINIO=${DOMINIO:-$(valore DOMINIO)}
IP=$(mio_ip)
[ -n "$IP" ] || IP=$(chiedi 'Scrivi l’indirizzo IPv4 di questo server (è nel pannello del fornitore): ')
if [ -z "$DOMINIO" ]; then
  echo "Scrivi l'indirizzo che vuoi usare, per esempio ore.tuaditta.ch"
  echo 'Se non ce l’hai ancora premi solo Invio: ne uso uno provvisorio, buono per provare.'
  DOMINIO=$(chiedi 'Indirizzo: ')
  DOMINIO=$(printf '%s' "$DOMINIO" | tr 'A-Z' 'a-z' | sed 's#^https\?://##; s#/.*$##; s/[[:space:]]//g')
  [ -n "$DOMINIO" ] || DOMINIO="${IP//./-}.sslip.io"
fi
[[ $DOMINIO =~ ^[a-z0-9.-]+$ ]] || fermo "“$DOMINIO” non è un indirizzo valido."
while [ "$DOMINIO" != localhost ] && ! getent ahostsv4 "$DOMINIO" | grep -q "^$IP "; do
  echo
  echo "$DOMINIO non porta ancora a questo server. Dove hai registrato il dominio, nella zona DNS, aggiungi:"
  echo "   tipo A    nome $DOMINIO    valore $IP"
  echo 'Di solito bastano pochi minuti.'
  [ "$(chiedi 'Invio per ricontrollare, oppure s per proseguire lo stesso: ')" = s ] && break
done

CODICE=$(valore CODICE_AVVIO); CODICE=${CODICE:-$(openssl rand -hex 12)}
CHIAVE=$(valore ANTHROPIC_API_KEY)
(umask 077; printf 'DOMINIO=%s\nCODICE_AVVIO=%s\nANTHROPIC_API_KEY=%s\n' "$DOMINIO" "$CODICE" "$CHIAVE" >"$CARTELLA/.env.nuovo")
mv "$CARTELLA/.env.nuovo" "$CARTELLA/.env"

dico '4 di 4. Costruisco e avvio (qualche minuto)'
cd "$CARTELLA"
docker compose up -d --build --quiet-pull || fermo 'L’avvio non è riuscito. Copia le righe qui sopra e mandale a chi ti assiste.'
docker image prune -f >/dev/null

if command -v ufw >/dev/null && ufw status | grep -q '^Status: active'; then ufw allow 80,443/tcp >/dev/null; fi

echo 'Aspetto il certificato di sicurezza…'
for _ in $(seq 40); do
  if stato=$(curl -fsS --max-time 5 "https://$DOMINIO/api/stato" 2>/dev/null); then break; fi
  sleep 3
done
if [ -z "${stato:-}" ]; then
  echo
  echo "Il programma gira, ma https://$DOMINIO non risponde ancora. Controlla che:"
  echo '  - nel firewall del fornitore siano aperte in entrata le porte TCP 80 e 443;'
  echo "  - $DOMINIO porti a $IP."
  echo 'Poi rilancia:  sudo bash installa.sh'
  exit 1
fi

dico 'Fatto.'
case $stato in
  *'"daConfigurare":true'*)
    echo 'Apri questo link e crea il tuo accesso da titolare. Non darlo a nessuno:'
    echo; echo "   https://$DOMINIO/#codice=$CODICE"; echo ;;
  *) echo "Il programma è aggiornato: https://$DOMINIO" ;;
esac
