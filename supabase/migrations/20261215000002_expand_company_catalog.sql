-- Company names come from the public PrestigeBench roster, plus local employers.
-- Keep the existing ID when any recognized name already exists in the catalog.
do $$
declare
  company record;
  company_id uuid;
begin
  for company in
    select * from (values
      ('Adobe', 'catalog/adobe.svg', null),
      ('Affirm', 'catalog/affirm.svg', null),
      ('Airbnb', 'catalog/airbnb.svg', null),
      ('Airtable', 'catalog/airtable.svg', null),
      ('Akuna Capital', 'catalog/akuna-capital.png', null),
      ('Amazon', 'amazon', null),
      ('AMD', 'catalog/amd.svg', null),
      ('Anduril', 'catalog/anduril.png', null),
      ('Anthropic', 'catalog/anthropic.svg', null),
      ('Apple', 'apple', null),
      ('Asana', 'catalog/asana.svg', null),
      ('Atlassian', 'catalog/atlassian.svg', null),
      ('Aurora Innovation', 'catalog/aurora-innovation.svg', array['Aurora']),
      ('Autodesk', 'catalog/autodesk.svg', null),
      ('BlackRock', 'catalog/blackrock.svg', null),
      ('Block / Square', 'catalog/square.svg', array['Block', 'Block Inc.', 'Square']),
      ('Bloomberg', 'catalog/bloomberg.png', null),
      ('Blue Origin', 'catalog/blue-origin.svg', null),
      ('BNY', 'bny', null),
      ('Box', 'catalog/box.svg', null),
      ('Brex', 'catalog/brex.svg', null),
      ('ByteDance', 'catalog/bytedance.svg', null),
      ('C3 AI', 'catalog/c3-ai.png', null),
      ('Canva', 'catalog/canva.svg', null),
      ('Capital One', 'catalog/capital-one.svg', null),
      ('Cisco', 'catalog/cisco.svg', null),
      ('Citadel', 'catalog/citadel.svg', null),
      ('Cloudflare', 'catalog/cloudflare.svg', null),
      ('Cohere', 'catalog/cohere.svg', null),
      ('Coinbase', 'catalog/coinbase.svg', null),
      ('Cruise', 'catalog/cruise.svg', null),
      ('Cursor', 'catalog/cursor.svg', null),
      ('D.E. Shaw', 'catalog/de-shaw.svg', array['DE Shaw', 'D. E. Shaw']),
      ('Databricks', 'catalog/databricks.svg', null),
      ('Datadog', 'catalog/datadog.svg', null),
      ('Discord', 'catalog/discord.svg', null),
      ('DocuSign', 'catalog/docusign.svg', null),
      ('DoorDash', 'catalog/doordash.svg', null),
      ('Dropbox', 'catalog/dropbox.svg', null),
      ('DRW', 'catalog/drw.png', array['DRW Trading']),
      ('Duolingo', 'catalog/duolingo.svg', null),
      ('eBay', 'catalog/ebay.svg', null),
      ('Etsy', 'catalog/etsy.svg', null),
      ('Expedia Group', 'catalog/expedia.svg', array['Expedia']),
      ('Federated Hermes', 'catalog/federated-hermes.svg', array['Federated Investors']),
      ('Figma', 'catalog/figma.svg', null),
      ('Figure AI', 'catalog/figure.png', null),
      ('Five Rings', 'catalog/five-rings.svg', null),
      ('Flexport', 'catalog/flexport.png', null),
      ('Flow Traders', 'catalog/flow-traders.svg', null),
      ('Gecko Robotics', 'catalog/gecko-robotics.svg', null),
      ('GitHub', 'catalog/github.svg', null),
      ('Glean', 'catalog/glean.png', null),
      ('Goldman Sachs', 'catalog/goldman.svg', null),
      ('Google', 'google', null),
      ('Google DeepMind', 'catalog/deepmind.svg', array['DeepMind']),
      ('Grubhub', 'catalog/grubhub.svg', null),
      ('HubSpot', 'catalog/hubspot.svg', null),
      ('Hudson River Trading', 'catalog/hrt.png', array['HRT']),
      ('Hugging Face', 'catalog/hugging-face.svg', null),
      ('Hulu', 'catalog/hulu.svg', null),
      ('IBM', 'catalog/ibm.svg', null),
      ('IMC Trading', 'catalog/imc-trading.svg', array['IMC']),
      ('Indeed', 'catalog/indeed.svg', null),
      ('Instacart', 'catalog/instacart.svg', null),
      ('Intel', 'catalog/intel.svg', null),
      ('Intuit', 'catalog/intuit.svg', null),
      ('Jane Street', 'catalog/jane-street.svg', null),
      ('JPMorgan Chase', 'catalog/jpmorgan.svg', array['JP Morgan', 'J.P. Morgan', 'JPMorgan', 'JPMC']),
      ('Jump Trading', 'catalog/jump-trading.svg', null),
      ('Kayak', 'catalog/kayak.png', null),
      ('LinkedIn', 'catalog/linkedin.svg', null),
      ('Lockheed Martin', 'catalog/lockheed-martin.svg', null),
      ('Lovable', 'catalog/lovable.svg', null),
      ('Lyft', 'catalog/lyft.svg', null),
      ('Meta', 'meta', null),
      ('Microsoft', 'microsoft', null),
      ('Midjourney', 'catalog/midjourney.svg', null),
      ('Mistral AI', 'catalog/mistral.svg', null),
      ('MongoDB', 'catalog/mongodb.svg', null),
      ('Morgan Stanley', 'catalog/morgan-stanley.svg', null),
      ('NASA', 'catalog/nasa.svg', null),
      ('Netflix', 'catalog/netflix.svg', null),
      ('Neuralink', 'catalog/neuralink.svg', null),
      ('Nike', 'catalog/nike.svg', null),
      ('Notion', 'catalog/notion.svg', null),
      ('Nuro', 'catalog/nuro.png', null),
      ('Nutanix', 'catalog/nutanix.svg', null),
      ('NVIDIA', 'catalog/nvidia.svg', null),
      ('Okta', 'catalog/okta.svg', null),
      ('OpenAI', 'catalog/openai.svg', null),
      ('Optiver', 'catalog/optiver.png', null),
      ('Oracle', 'catalog/oracle.svg', null),
      ('Palantir', 'catalog/palantir.svg', null),
      ('PayPal', 'catalog/paypal.svg', null),
      ('Peloton', 'catalog/peloton.svg', null),
      ('Perplexity', 'catalog/perplexity.svg', null),
      ('Pinterest', 'catalog/pinterest.svg', null),
      ('Plaid', 'catalog/plaid.svg', null),
      ('PNC', 'pnc', null),
      ('Postmates', 'catalog/postmates.svg', null),
      ('Qualtrics', 'catalog/qualtrics.svg', null),
      ('Quora', 'catalog/quora.svg', null),
      ('Radix Trading', 'catalog/radix-trading.png', null),
      ('Ramp', 'catalog/ramp.svg', null),
      ('Red Hat', 'catalog/red-hat.svg', null),
      ('Reddit', 'catalog/reddit.svg', null),
      ('Redfin', 'catalog/redfin.png', null),
      ('Renaissance Technologies', 'catalog/rentech.png', array['RenTech']),
      ('Riot Games', 'catalog/riot-games.svg', null),
      ('Rippling', 'catalog/rippling.svg', null),
      ('Robinhood', 'catalog/robinhood.svg', null),
      ('Roblox', 'roblox', null),
      ('Runway', 'catalog/runway.svg', null),
      ('Salesforce', 'catalog/salesforce.svg', null),
      ('Samsara', 'catalog/samsara.png', null),
      ('Samsung', 'catalog/samsung.svg', null),
      ('Scale AI', 'catalog/scale-ai.png', null),
      ('ServiceNow', 'catalog/servicenow.svg', null),
      ('Shopify', 'catalog/shopify.svg', null),
      ('Slack', 'catalog/slack.svg', null),
      ('Snap', 'catalog/snap.png', null),
      ('Snowflake', 'catalog/snowflake.svg', null),
      ('SpaceX', 'catalog/spacex.svg', null),
      ('Splunk', 'catalog/splunk.svg', null),
      ('Spotify', 'catalog/spotify.svg', null),
      ('Stripe', 'catalog/stripe.svg', null),
      ('Susquehanna International Group', 'susquehanna', null),
      ('Tableau', 'catalog/tableau.svg', null),
      ('Tanium', 'catalog/tanium.png', null),
      ('Tesla', 'catalog/tesla.svg', null),
      ('The Walt Disney Company', 'catalog/disney.svg', array['Disney', 'Walt Disney Company']),
      ('Twilio', 'catalog/twilio.svg', null),
      ('Twitch', 'catalog/twitch.svg', null),
      ('Two Sigma', 'catalog/two-sigma.png', null),
      ('Uber', 'catalog/uber.svg', null),
      ('Visa', 'catalog/visa.svg', null),
      ('VMware', 'catalog/vmware.svg', null),
      ('Walmart Global Tech', 'catalog/walmart.svg', array['Walmart']),
      ('Waymo', 'catalog/waymo.png', null),
      ('Workday', 'catalog/workday.svg', null),
      ('X', 'catalog/x.svg', array['Twitter', 'X (Twitter)']),
      ('xAI', 'catalog/xai.svg', null),
      ('Yelp', 'catalog/yelp.svg', null),
      ('Zillow', 'catalog/zillow.svg', null),
      ('Zoom', 'catalog/zoom.svg', null)
    ) as seed(name, logo, aliases)
  loop
    select n.company_id into company_id
    from csc.company_names n
    where n.name_key = csc.company_name_key(company.name)
       or n.name_key in (select csc.company_name_key(alias) from unnest(company.aliases) as alias)
    order by (n.name_key = csc.company_name_key(company.name)) desc, n.name_key
    limit 1;

    if company_id is null then
      insert into csc.companies (name, logo_key)
      values (company.name, company.logo) returning id into company_id;
    else
      update csc.companies set logo_key = company.logo
      where id = company_id and logo_key is null;
    end if;

    insert into csc.company_names (name_key, company_id)
    select csc.company_name_key(label), company_id
    from unnest(array_prepend(company.name, company.aliases)) as label
    on conflict on constraint company_names_pkey do nothing;
  end loop;
end $$;

update csc.profiles p set current_company_id = n.company_id
from csc.company_names n
where p.current_company_id is null
  and n.name_key = csc.company_name_key(p.current_company);
