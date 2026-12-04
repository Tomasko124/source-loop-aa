---
title: "Fine-tuning (deep learning) - Wikipedia"
url: "https://en.wikipedia.org/wiki/Fine-tuning_(deep_learning)"
---

Fine-tuning (deep learning) - Wikipedia 

 Jump to content 

 From Wikipedia, the free encyclopedia 

 Machine learning technique 

 In deep learning , fine-tuning is the process of adapting a computational model trained for one task (the upstream task ) to perform a different, usually more specific, task (the downstream task ). [ 1 ] It is considered a form of transfer learning , as it reuses knowledge learned from the original training objective. [ 2 ] [ 3 ] 

 Fine-tuning involves applying additional training (e.g., on new data) to the parameters of a neural network that have been pre-trained. [ 4 ] [ 5 ] Many variants exist. The additional training can be applied to the entire neural network, or to only a subset of its layers , in which case the layers that are not being fine-tuned are "frozen" (i.e., not changed during backpropagation ). [ 6 ] A model may also be augmented with "adapters"—lightweight modules inserted into the model's architecture that nudge the embedding space for domain adaptation. These contain far fewer parameters than the original model and can be fine-tuned in a parameter-efficient way by tuning only their weights and leaving the rest of the model's weights frozen. [ 7 ] 

 For some architectures, such as convolutional neural networks , it is common to keep the earlier layers (those closest to the input layer) frozen, as they capture lower-level features , while later layers often discern high-level features that can be more related to the task that the model is trained on. [ 6 ] [ 8 ] 

 Models that are pre-trained on large, general corpora are usually fine-tuned by reusing their parameters as a starting point and adding a task-specific layer trained from scratch. [ 9 ] Fine-tuning the full model is also common and often yields better results, but is more computationally expensive. [ 10 ] 

 Fine-tuning is typically accomplished via supervised learning , but there are also techniques to fine-tune a model using weak supervision . [ 11 ] Fine-tuning can be combined with a reinforcement learning from human feedback -based objective to produce language models such as ChatGPT (a fine-tuned version of GPT models ) and Sparrow . [ 12 ] [ 13 ] 

 Robustness
 [ edit ] 
 Fine-tuning can degrade a model's robustness to distribution shifts . [ 14 ] [ 15 ] One mitigation is to linearly interpolate a fine-tuned model's weights with the weights of the original model, which can greatly increase out-of-distribution performance while largely retaining the in-distribution performance of the fine-tuned model. [ 16 ] 

 Variants
 [ edit ] 
 Low-rank adaptation
 [ edit ] 
 Low-rank adaptation (LoRA) is an adapter-based technique for efficiently fine-tuning models. The basic idea is to design a low- rank matrix that is then added to the original matrix. [ 17 ] An adapter, in this context, is a collection of low-rank matrices which, when added to a base model, produces a fine-tuned model. It allows for performance that approaches full-model fine-tuning with lower space requirements. A language model with billions of parameters may be LoRA fine-tuned with only several millions of parameters.

 LoRA-based fine-tuning has become popular in the Stable Diffusion community. [ 18 ] Support for LoRA was integrated into the diffusers library from Hugging Face . [ 19 ] Support for LoRA and similar techniques is also available for a wide range of other models through Hugging Face's parameter-efficient fine-tuning (PEFT) package. [ 20 ] 

 Representation fine-tuning
 [ edit ] 
 Representation fine-tuning (ReFT) is a technique developed by researchers at Stanford University aimed at fine-tuning large language models (LLMs) by modifying less than 1% of their representations. Unlike parameter-efficient fine-tuning (PEFT) methods, which mainly focus on updating weights, ReFT targets representations. ReFT methods operate on a frozen base model and learn task-specific interventions on hidden representations and train interventions that manipulate a small fraction of model representations to steer model behaviors towards solving downstream tasks at inference time. One specific method within the ReFT family is low-rank linear subspace ReFT (LoReFT), which intervenes on hidden representations in the linear subspace spanned by a low-rank projection matrix. LoReFT can be seen as the representation-based equivalent of low-rank adaptation (LoRA). [ 21 ] [ undue weight? – discuss ] 

 Applications
 [ edit ] 

 Natural language processing
 [ edit ] 

 Fine-tuning is common in natural language processing (NLP), especially in the domain of language modeling . Large language models like OpenAI 's series of GPT foundation models can be fine-tuned on data for specific downstream NLP tasks (tasks that use a pre-trained model) to improve performance over the unmodified pre-trained model. [ 10 ] 

 Platforms such as Semrush 's AI Visibility Toolkit and Enterprise AIO exemplify how fine-tuned models are being used for entity-level monitoring; tracking how named entities are referenced and represented within responses generated by large-language-model-based answer engines. [ 22 ] 

 Commercial models
 [ edit ] 

 Commercially-offered large language models can sometimes be fine-tuned if the provider offers a fine-tuning API. As of June 19, 2023, language model fine-tuning APIs are offered by OpenAI and Microsoft Azure 's Azure OpenAI Service for a subset of their models, as well as by Google Cloud Platform for some of their PaLM models, and by others. [ 23 ] [ 24 ] [ 25 ] 

 See also
 [ edit ] 
 Catastrophic forgetting 
 Continual learning 
 Domain adaptation 
 Foundation model 
 Hyperparameter optimization 
 Overfitting 

 References
 [ edit ] 

 ↑ von Csefalvay, Chris (2026). "3. Supervised Fine-Tuning: The Foundation Technique.". Post-Training: A Practical Guide for AI Engineers and Developers . No Starch Press. pp.   69– 101. ISBN   978-1-7185-0520-9 . 
 ↑ Botwright, Rob (2024). Deep Learning: Computer Vision, Python Machine Learning And Neural Networks . Pastor Publishing Ltd. ISBN   978-1-83938-625-1 . 
 ↑ Abhijeet, Sarkar (7 January 2025). Deep Learning Dynamics: The Science Behind AI Training: Exploring the Strategies, Challenges, and Innovations Shaping Modern AI Development Kindle Edition . Abhijeet Sarkar. ISBN   979-8-230-32461-4 . 
 ↑ Menshawy, Ahmed (2018). Deep Learning By Example: A hands-on guide to implementing advanced machine learning algorithms and neural networks . Packt Publishing. ISBN   978-1788395762 . 
 ↑ Quinn, Joanne (2020). Dive into deep learning: tools for engagement . SAGE Publications. p.   551. ISBN   978-1-5443-6137-6 . Archived from the original on January 10, 2023 . Retrieved January 10, 2023 . 
 1 2 "CS231n Convolutional Neural Networks for Visual Recognition" . cs231n.github.io . Retrieved 9 March 2023 . 
 ↑ Liu, Haokun; Tam, Derek; Muqeeth, Mohammed; Mohta, Jay; Huang, Tenghao; Bansal, Mohit; Raffel, Colin A (2022). Koyejo, S.; Mohamed, S.; Agarwal, A.; Belgrave, D.; Cho, K.; Oh, A. (eds.). Few-Shot Parameter-Efficient Fine-Tuning is Better and Cheaper than In-Context Learning (PDF) . Advances in Neural Information Processing Systems. Vol.   35. Curran Associates, Inc. pp.   1950– 1965. 
 ↑ Zeiler, Matthew D; Fergus, Rob (2013). "Visualizing and Understanding Convolutional Networks". ECCV . arXiv : 1311.2901 . 
 ↑ Dodge, Jesse; Ilharco, Gabriel; Schwartz, Roy; Farhadi, Ali; Hajishirzi, Hannaneh ; Smith, Noah (2020). "Fine-Tuning Pretrained Language Models: Weight Initializations, Data Orders, and Early Stopping". arXiv : 2002.06305 [ cs.CL ]. 
 1 2 Dingliwal, Saket; Shenoy, Ashish; Bodapati, Sravan; Gandhe, Ankur; Gadde, Ravi Teja; Kirchhoff, Katrin (2021). "Prompt Tuning GPT-2 language model for parameter-efficient domain adaptation of ASR systems". InterSpeech . arXiv : 2112.08718 . 
 ↑ Yu, Yue; Zuo, Simiao; Jiang, Haoming; Ren, Wendi; Zhao, Tuo; Zhang, Chao (2020). "Fine-Tuning Pre-trained Language Model with Weak Supervision: A Contrastive-Regularized Self-Training Approach". Association for Computational Linguistics . arXiv : 2010.07835 . 
 ↑ "Introducing ChatGPT" . openai.com . Retrieved 9 March 2023 . 
 ↑ Glaese, Amelia; McAleese, Nat; Trębacz, Maja; Aslanides, John; Firoiu, Vlad; Ewalds, Timo; Rauh, Maribeth; Weidinger, Laura; Chadwick, Martin; Thacker, Phoebe; Campbell-Gillingham, Lucy; Uesato, Jonathan; Huang, Po-Sen; Comanescu, Ramona; Yang, Fan; See, Abigail; Dathathri, Sumanth; Greig, Rory; Chen, Charlie; Fritz, Doug; Elias, Jaume Sanchez; Green, Richard; Mokrá, Soňa; Fernando, Nicholas; Wu, Boxi; Foley, Rachel; Young, Susannah; Gabriel, Iason; Isaac, William; Mellor, John; Hassabis, Demis; Kavukcuoglu, Koray; Hendricks, Lisa Anne; Irving, Geoffrey (2022). "Improving alignment of dialogue agents via targeted human judgements". DeepMind . arXiv : 2209.14375 . 
 ↑ Radford, Alec; Kim, Jong Wook; Hallacy, Chris; Ramesh, Aditya; Goh, Gabriel; Agarwal, Sandhini; Sastry, Girish; Askell, Amanda; Mishkin, Pamela; Clark, Jack; Krueger, Gretchen; Sutskever, Ilya (2021). "Learning Transferable Visual Models From Natural Language Supervision". arXiv : 2103.00020 [ cs.CV ]. 
 ↑ Kumar, Ananya; Raghunathan, Aditi; Jones, Robbie; Ma, Tengyu; Liang, Percy (2022). "Fine-Tuning can Distort Pretrained Features and Underperform Out-of-Distribution". ICLR . arXiv : 2202.10054 . 
 ↑ Wortsman, Mitchell; Ilharco, Gabriel; Kim, Jong Wook; Li, Mike; Kornblith, Simon; Roelofs, Rebecca; Gontijo-Lopes, Raphael; Hajishirzi, Hannaneh ; Farhadi, Ali; Namkoong, Hongseok; Schmidt, Ludwig (2022). "Robust fine-tuning of zero-shot models". arXiv : 2109.01903 [ cs.CV ]. 
 ↑ Hu, Edward J.; Shen, Yelong; Wallis, Phillip; Allen-Zhu, Zeyuan; Li, Yuanzhi; Wang, Shean; Wang, Lu; Chen, Weizhu (2022-01-28). "LoRA: Low-Rank Adaptation of Large Language Models" . ICLR . arXiv : 2106.09685 . 
 ↑ Ryu, Simo (February 13, 2023). "Using Low-rank adaptation to quickly fine-tune diffusion models" . GitHub . Retrieved June 19, 2023 . 
 ↑ Cuenca, Pedro; Paul, Sayak (January 26, 2023). "Using LoRA for Efficient Stable Diffusion Fine-Tuning" . Hugging Face . Retrieved June 19, 2023 . 
 ↑ "Parameter-Efficient Fine-Tuning using 🤗 PEFT" . huggingface.co . Retrieved 2023-06-20 . 
 ↑ Wu, Zhengxuan; Arora, Aryaman; Wang, Zheng; Geiger, Atticus; Jurafsky, Dan; Manning, Christopher D.; Potts, Christopher (2024-04-07), ReFT: Representation Finetuning for Language Models , arXiv : 2404.03592 
 ↑ "Brands target AI chatbots as users switch from Google search" . Financial Times . 
 ↑ "Fine-tuning" . OpenAI . Retrieved 2023-06-19 . 
 ↑ "Learn how to customize a model for your application" . Microsoft . Retrieved 2023-06-19 . 
 ↑ "Tune text foundation models" . Google Cloud . Retrieved 2023-06-19 . 

 v t e Generative AI Concepts 
 Autoencoder 
 Deep learning 
 Fine-tuning 
 Foundation model 
 Generative adversarial network 
 Generative pre-trained transformer 
 Large language model 
 Model Context Protocol 
 Neural network 
 Prompt engineering 
 Reinforcement learning from human feedback 
 Retrieval-augmented generation 
 Self-supervised learning 
 Stochastic parrot 
 Synthetic data 
 Top-p sampling 
 Transformer 
 Variational autoencoder 
 Vibe coding 
 Vision transformer 
 Word embedding 
 Models Text 
 Amazon Nova 
 Baichuan 
 Character.ai 
 Claude 
 Command 
 DeepSeek 
 Doubao 
 Ernie 
 EXAONE 
 Fountain of Wisdom 
 Gemini 
 Gemma 
 GLM 
 GPT 
 ChatGPT 
 Grok 
 IBM Granite 
 Kimi 
 MAI 
 Microsoft Copilot 
 Mistral 
 MiniMax 
 Muse Spark 
 Nemotron 
 Perplexity 
 Solar 
 Poe 
 HKChat 
 Qwen 
 Tencent Hy 
 Xiaomi MiMo 
 You.com 
 01.AI 
 Image 
 Adobe Firefly 
 Flux 
 GPT Image 
 Ideogram 
 Midjourney 
 Nano Banana 
 Recraft 
 Seedream 
 Stable Diffusion 
 Video 
 Dream Machine 
 Genie 
 world model 
 MiniMax H3 
 Kling AI 
 LTX 
 Runway Gen 
 Seedance 
 Sora 
 Veo 
 Speech 
 15.ai 
 Eleven 
 Gemini Speech 
 MiniMax Speech 
 Music 
 Eleven Music 
 Endel 
 MiniMax Music 
 Riffusion 
 Suno 
 Udio 
 Products Coding tools 
 Claude Code 
 Codex 
 Cursor 
 Devin AI 
 GitHub Copilot 
 Google Antigravity 
 Replit 
 Agents 
 AutoGPT 
 ChatGPT agent 
 Claude Cowork 
 Gemini Spark 
 Manus 
 MiniMax Agent 
 OpenClaw 
 Applications 
 AI-generated content in American politics 
 Deepfake 
 audio 
 Slop 
 slopaganda 
 Companies 
 Aleph Alpha 
 Anthropic 
 Anysphere 
 Baichuan 
 Canva 
 Cognition AI 
 Cohere 
 Contextual AI 
 DeepSeek 
 DeepL 
 EleutherAI 
 ElevenLabs 
 Google 
 AI 
 DeepMind 
 HeyGen 
 Hugging Face 
 Inflection AI 
 Invisible Technologies 
 Kuaishou 
 Lightricks 
 Lovable 
 Luma Labs 
 Meta AI 
 Meta Superintelligence Labs 
 Microsoft AI 
 MiniMax 
 Mistral AI 
 Moonshot AI 
 OpenAI 
 Perplexity AI 
 Runway 
 Safe Superintelligence 
 Sakana AI 
 Salesforce 
 Scale AI 
 SoundHound AI 
 SpaceXAI 
 Stability AI 
 StepFun 
 Synthesia 
 Thinking Machines Lab 
 Upstage 
 Xiaomi 
 Z.ai 
 Controversies 
 Generative AI pornography 
 Deepfake pornography 
 on Grok 
 of Taylor Swift 
 Pause Giant AI Experiments 
 Removal of Sam Altman from OpenAI 
 Statement on AI Risk 
 Tay (chatbot) 
 Théâtre D'opéra Spatial 
 Voiceverse NFT plagiarism 

 Category 
 Commons 

 Retrieved from " https://en.wikipedia.org/w/index.php?title=Fine-tuning_(deep_learning)&oldid=1384627410 " 
 Categories : Machine learning Deep learning Hidden categories: Articles with short description Short description is different from Wikidata Articles with minor POV problems from June 2026 

 Search 

 Search 

 Fine-tuning (deep learning) 

 17 languages 

 Add topic
