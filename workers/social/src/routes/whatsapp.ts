import { Hono } from 'hono';
import { waGetPhoneNumber, waSendText, waSendTemplate, waSendImage, waSendVideo, waGetTemplates, waGetPhoneNumbers, waCreateTemplate, waGetTemplateLibrary, waSendMessage } from '../services/meta-api';

const app = new Hono();

app.get('/phone-number/:phoneNumberId', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await waGetPhoneNumber(c.req.param('phoneNumberId'), token));
});

app.get('/phone-numbers/:wabaId', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await waGetPhoneNumbers(c.req.param('wabaId'), token));
});

app.get('/templates/:wabaId', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  return c.json(await waGetTemplates(c.req.param('wabaId'), token));
});

app.post('/send/text', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { phone_number_id, to, message } = await c.req.json();
  return c.json(await waSendText(phone_number_id, token, to, message));
});

app.post('/send/template', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { phone_number_id, to, template_name, language_code, variables } = await c.req.json();
  return c.json(await waSendTemplate(phone_number_id, token, to, template_name, language_code, variables));
});

app.post('/send/image', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { phone_number_id, to, image_url, caption } = await c.req.json();
  return c.json(await waSendImage(phone_number_id, token, to, image_url, caption));
});

app.post('/send/video', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { phone_number_id, to, video_url, caption } = await c.req.json();
  return c.json(await waSendVideo(phone_number_id, token, to, video_url, caption));
});

app.post('/send/single-product', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { phone_number_id, to, template_name, product_id, header_text, body_variables } = await c.req.json();
  const components: any[] = [];
  
  if (header_text) {
    components.push({
      type: 'header',
      parameters: [{ type: 'text', text: header_text }]
    });
  }
  
  if (body_variables && body_variables.length > 0) {
    components.push({
      type: 'body',
      parameters: body_variables.map((v: string) => ({ type: 'text', text: v }))
    });
  }
  
  components.push({
    type: 'button',
    sub_type: 'CATALOG',
    index: 0,
    parameters: [{
      type: 'action',
      action: { thumbnail_product_retailer_id: product_id }
    }]
  });

  return c.json(await waSendMessage(phone_number_id, token, to, {
    type: 'template',
    template: {
      name: template_name,
      language: { code: 'en_US' },
      components
    }
  }));
});

app.post('/send/multi-product', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { phone_number_id, to, template_name, thumbnail_product_id, sections, header_text, body_variables } = await c.req.json();
  const components: any[] = [];
  
  if (header_text) {
    components.push({
      type: 'header',
      parameters: [{ type: 'text', text: header_text }]
    });
  }
  
  if (body_variables && body_variables.length > 0) {
    components.push({
      type: 'body',
      parameters: body_variables.map((v: string) => ({ type: 'text', text: v }))
    });
  }
  
  components.push({
    type: 'button',
    sub_type: 'mpm',
    index: 0,
    parameters: [{
      type: 'action',
      action: {
        thumbnail_product_retailer_id: thumbnail_product_id,
        sections
      }
    }]
  });

  return c.json(await waSendMessage(phone_number_id, token, to, {
    type: 'template',
    template: {
      name: template_name,
      language: { code: 'en_US' },
      components
    }
  }));
});

app.post('/send/catalog', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const { phone_number_id, to, template_name, thumbnail_product_id, body_variables } = await c.req.json();
  const components: any[] = [];
  
  if (body_variables && body_variables.length > 0) {
    components.push({
      type: 'body',
      parameters: body_variables.map((v: string) => ({ type: 'text', text: v }))
    });
  }
  
  const buttonParams = thumbnail_product_id ? [{
    type: 'action',
    action: { thumbnail_product_retailer_id: thumbnail_product_id }
  }] : [];
  
  components.push({
    type: 'button',
    sub_type: 'CATALOG',
    index: 0,
    parameters: buttonParams
  });

  return c.json(await waSendMessage(phone_number_id, token, to, {
    type: 'template',
    template: {
      name: template_name,
      language: { code: 'en_US' },
      components
    }
  }));
});

app.post('/templates/:wabaId', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const template = await c.req.json();
  return c.json(await waCreateTemplate(c.req.param('wabaId'), token, template));
});

app.get('/template-library', async (c) => {
  const token = c.req.query('access_token');
  if (!token) return c.json({ error: 'access_token required' }, 400);
  const search = c.req.query('search');
  const topic = c.req.query('topic');
  const language = c.req.query('language');
  return c.json(await waGetTemplateLibrary(token, { search, topic, language }));
});

export { app as whatsappRoutes };
